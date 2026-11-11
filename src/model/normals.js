// P1.1 normal pass (style "smooth" only; the pixel style keeps every builder's own normals).
//
// Runs once on the finished mesh (after booleans, merge, CTM, overlays and displacement), so cut and
// merged results get the same shading rules as untouched parts. Steps:
//   1. weld every base vertex by position (tolerance: 0.1 mm = 0.0032 internal units at 32 per metre),
//      logically: no vertex is merged or dropped, so UVs, UV seams, skin weights, morph targets,
//      vertex colours and tangents (computed at export from these normals) all survive;
//   2. around each welded position, group the triangles into smoothing fans: two triangles sharing an
//      edge join when they have the same texture and material, neither is "flat" or hard, and their
//      angle is under the crease angle (default from the asset class; per model and per part:
//      crease:<degrees>). Bevel faces (f.soft, written by P1.2 bevels) join up to 95 degrees, so a
//      bevel reads as a soft edge; but two flat (non-bevel) faces in one fan must still pass the crease
//      test against each other, else the fan splits and each bevel face goes to the nearest flat group;
//   3. one normal per fan: area-and-angle weighted ("smooth"), or only the largest flat regions
//      ("face_weighted"). In both modes a bevel face never bends the normal of a flat face it borders.
//   4. decal / overlay shells take the normal of the surface they sit on.
// Per face: f.crease (deg), f.nm (normals mode), f.soft (bevel face), f.hard (every edge hard).
// Modes: smooth (default) | face_weighted | flat (deliberately faceted) | source (the builder's normals).
// Data is kept in typed arrays with integer grid hashing: time and memory grow linearly with triangles.
import { UNITS_PER_METRE } from './style.js';

export const NORMAL_MODES = ['smooth', 'face_weighted', 'flat', 'source'];
/** Weld tolerance in metres (0.1 mm). */
export const WELD_M = 0.0001;
const SOFT_COS = Math.cos((95 * Math.PI) / 180);
const ROUND_COS = Math.cos((89.5 * Math.PI) / 180);
const FLAT_COS = Math.cos((0.5 * Math.PI) / 180);
const POLE_COS = Math.cos((45 * Math.PI) / 180);
const F_SOFT = 1, F_HARD = 2, F_EXPLICIT = 4, F_ZERO = 8;
const M_SMOOTH = 0, M_FW = 1, M_FLAT = 2;

/** Validate a normals mode (model or part). -> the mode, or throws with the fix. */
export function normMode(v, where = 'normals') {
  if (v === undefined || v === null) return undefined;
  if (!NORMAL_MODES.includes(v)) throw new Error(`${where} must be "smooth" (default: weighted, split at the crease angle), "face_weighted" (big flat faces stay flat next to bevels), "flat" (faceted low-poly) or "source" (each part's own normals); got ${JSON.stringify(v)}`);
  return v;
}
/** Validate a crease angle in degrees (model or part). */
export function normCrease(v, where = 'crease') {
  if (v === undefined || v === null) return undefined;
  const d = Number(v);
  if (typeof v === 'boolean' || !Number.isFinite(d) || d < 0 || d > 180) throw new Error(`${where} must be an angle 0..180 degrees (edges sharper than it stay hard; 0 = every edge hard, bevel strips included; 180 = all smooth); got ${JSON.stringify(v)}`);
  return d;
}

/** Integer 3D grid with chained cells (open addressing on the cell coordinates). */
class Grid {
  constructor(n) {
    let size = 16;
    while (size < n * 2) size *= 2;
    this.mask = size - 1;
    this.table = new Int32Array(size).fill(-1); // slot -> cell
    this.cx = new Int32Array(n + 1); this.cy = new Int32Array(n + 1); this.cz = new Int32Array(n + 1);
    this.head = new Int32Array(n + 1);
    this.cells = 0;
    this.next = new Int32Array(n + 1); // item -> next item in its cell
  }
  slot(x, y, z) {
    // murmur3 finaliser over the three coordinates: well spread, so probing stays short
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y ^ 0x85ebca6b, 0xc2b2ae35) ^ Math.imul(z ^ 0x27d4eb2f, 0x165667b1);
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
    h &= this.mask;
    for (;;) {
      const c = this.table[h];
      if (c < 0 || (this.cx[c] === x && this.cy[c] === y && this.cz[c] === z)) return h;
      h = (h + 1) & this.mask;
    }
  }
  /** First item of cell (x,y,z), or -1. */
  first(x, y, z) { const c = this.table[this.slot(x, y, z)]; return c < 0 ? -1 : this.head[c]; }
  add(x, y, z, item) {
    const h = this.slot(x, y, z);
    let c = this.table[h];
    if (c < 0) { c = this.cells++; this.table[h] = c; this.cx[c] = x; this.cy[c] = y; this.cz[c] = z; this.head[c] = -1; }
    this.next[item] = this.head[c];
    this.head[c] = item;
  }
}

/**
 * Recompute the normals of every base group of mesh in place, then align overlay shells. opts: {crease
 * (deg, default 35), mode (default "smooth"), creaseExplicit, weld (internal units)}. -> stats {mode,
 * crease, positions, split_positions, triangles}.
 */
export function normalPass(mesh, opts = {}) {
  const crease0 = opts.crease ?? 35, mode0 = opts.mode ?? 'smooth';
  const tol = opts.weld ?? WELD_M * UNITS_PER_METRE;
  const groups = [...mesh.groups.values()].filter((g) => !g.overlay && g.faces);
  // ---- count, then fill the triangle arrays
  let T = 0;
  for (const g of groups) for (const f of g.faces) if ((f.nm ?? mode0) !== 'source') T += f.ic / 3;
  const tg = new Int32Array(T), tf = new Int32Array(T), tv = new Int32Array(T * 3), tw = new Int32Array(T * 3);
  const tn = new Float64Array(T * 3), ta = new Float64Array(T), tang = new Float64Array(T * 3), tcos = new Float64Array(T);
  const tmode = new Uint8Array(T), tflag = new Uint8Array(T), tdom = new Int32Array(T), tpid = new Int32Array(T);
  const faces = [], domains = new Map(), degen = [];
  let n = 0;
  groups.forEach((g, gi) => {
    for (const f of g.faces) {
      const mode = f.nm ?? mode0;
      if (mode === 'source') continue;
      const fi = faces.length;
      faces.push(f);
      degen.push(gi, fi);
      const dk = `${g.tex.key}|${f.mat ?? ''}`;
      if (!domains.has(dk)) domains.set(dk, domains.size);
      const dom = domains.get(dk), cr = f.crease ?? crease0, cs = Math.cos((Math.min(180, cr) * Math.PI) / 180) - 1e-6; // a dihedral equal to the crease (to rounding) is smooth
      const flag = (f.soft ? F_SOFT : 0) | (f.hard ? F_HARD : 0) | (f.crease !== undefined || opts.creaseExplicit ? F_EXPLICIT : 0) | (cr <= 0 ? F_ZERO : 0);
      const md = mode === 'flat' ? M_FLAT : mode === 'face_weighted' ? M_FW : M_SMOOTH;
      const P = g.pos;
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const a = g.idx[i], b = g.idx[i + 1], c = g.idx[i + 2];
        const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2], cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x, l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (!(l > 1e-12)) continue;
        tg[n] = gi; tf[n] = fi; tv[n * 3] = a; tv[n * 3 + 1] = b; tv[n * 3 + 2] = c;
        tn[n * 3] = nx / l; tn[n * 3 + 1] = ny / l; tn[n * 3 + 2] = nz / l; ta[n] = l / 2;
        tang[n * 3] = corner(e1x, e1y, e1z, e2x, e2y, e2z);
        tang[n * 3 + 1] = corner(cx - bx, cy - by, cz - bz, ax - bx, ay - by, az - bz);
        tang[n * 3 + 2] = corner(ax - cx, ay - cy, az - cz, bx - cx, by - cy, bz - cz);
        tcos[n] = cs; tmode[n] = md; tflag[n] = flag; tdom[n] = dom; tpid[n] = f.pid ?? -1;
        n++;
      }
    }
  });
  T = n;
  // ---- weld: one id per referenced (group, storage vertex), positions within tol share an id
  const vid = groups.map((g) => new Int32Array(g.pos.length / 3).fill(-1));
  const grid = new Grid(T * 3);
  const wx = new Float64Array(T * 3), wy = new Float64Array(T * 3), wz = new Float64Array(T * 3);
  let W = 0;
  const cs = 2 * tol;
  for (let c = 0; c < T * 3; c++) {
    const t = (c / 3) | 0, g = tg[t], v = tv[c], ids = vid[g];
    if (ids[v] >= 0) { tw[c] = ids[v]; continue; }
    const P = groups[g].pos, x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    // cells of 2 x tol: a point within tol is in this cell or in a neighbour on the near side (8 cells,
    // own cell first: most corners are exact duplicates found in one lookup)
    const fx = x / cs, fy = y / cs, fz = z / cs, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const sx = fx - ix < 0.5 ? -1 : 1, sy = fy - iy < 0.5 ? -1 : 1, sz = fz - iz < 0.5 ? -1 : 1;
    let found = -1;
    for (let q = 0; q < 8 && found < 0; q++) {
      for (let it = grid.first(ix + (q & 1 ? sx : 0), iy + (q & 2 ? sy : 0), iz + (q & 4 ? sz : 0)); it >= 0; it = grid.next[it]) {
        if (Math.abs(wx[it] - x) <= tol && Math.abs(wy[it] - y) <= tol && Math.abs(wz[it] - z) <= tol) { found = it; break; }
      }
    }
    if (found < 0) { found = W++; wx[found] = x; wy[found] = y; wz[found] = z; grid.add(ix, iy, iz, found); }
    ids[v] = found;
    tw[c] = found;
  }
  // ---- incidence (CSR): corners per welded position
  const off = new Int32Array(W + 1);
  for (let c = 0; c < T * 3; c++) off[tw[c] + 1]++;
  for (let w = 0; w < W; w++) off[w + 1] += off[w];
  const inc = new Int32Array(T * 3), fill = off.slice(0, W);
  for (let c = 0; c < T * 3; c++) inc[fill[tw[c]]++] = c;
  let maxDeg = 0;
  for (let w = 0; w < W; w++) maxDeg = Math.max(maxDeg, off[w + 1] - off[w]);
  // local scratch (reused for every position)
  const lo = new Int32Array(maxDeg * 2), lt = new Int32Array(maxDeg * 2), lord = new Int32Array(maxDeg * 2);
  const ltri = new Int32Array(maxDeg), lpar = new Int32Array(maxDeg), hpar = new Int32Array(maxDeg), lgrp = new Int32Array(maxDeg);
  const dotT = (a, b) => tn[a * 3] * tn[b * 3] + tn[a * 3 + 1] * tn[b * 3 + 1] + tn[a * 3 + 2] * tn[b * 3 + 2];
  const cornerOf = (t, w) => (tw[t * 3] === w ? 0 : tw[t * 3 + 1] === w ? 1 : 2);
  // pairs of triangles round position w that share an edge (w, other): sorted by the other end
  const pairsAt = (w) => {
    const s = off[w], e = off[w + 1], m = e - s;
    let k = 0;
    for (let j = 0; j < m; j++) {
      const c = inc[s + j], t = (c / 3) | 0, q = c % 3;
      ltri[j] = t;
      lo[k] = tw[t * 3 + ((q + 1) % 3)]; lt[k] = j; k++;
      lo[k] = tw[t * 3 + ((q + 2) % 3)]; lt[k] = j; k++;
    }
    for (let i = 0; i < k; i++) lord[i] = i;
    // insertion sort by other id (lists are short; a pole sorts its own few hundred at most)
    for (let i = 1; i < k; i++) { const x = lord[i], key = lo[x]; let j = i - 1; while (j >= 0 && lo[lord[j]] > key) { lord[j + 1] = lord[j]; j--; } lord[j + 1] = x; }
    return { m, k };
  };
  // ---- flat regions (coplanar, edge-connected, one domain): a face however it was triangulated
  const rpar = new Int32Array(T);
  for (let t = 0; t < T; t++) rpar[t] = t;
  const rfind = (i) => { while (rpar[i] !== i) { rpar[i] = rpar[rpar[i]]; i = rpar[i]; } return i; };
  for (let w = 0; w < W; w++) {
    const { k } = pairsAt(w);
    for (let a = 0; a < k;) {
      let b = a + 1;
      while (b < k && lo[lord[b]] === lo[lord[a]]) b++;
      for (let x = a; x < b; x++) for (let y = x + 1; y < b; y++) {
        const t1 = ltri[lt[lord[x]]], t2 = ltri[lt[lord[y]]];
        if (tdom[t1] === tdom[t2] && dotT(t1, t2) >= FLAT_COS) { const r1 = rfind(t1), r2 = rfind(t2); if (r1 !== r2) rpar[r1] = r2; }
      }
      a = b;
    }
  }
  const rarea = new Float64Array(T);
  for (let t = 0; t < T; t++) rarea[rfind(t)] += ta[t];
  const regionArea = (t) => rarea[rfind(t)];
  // builder normal at the storage vertex of triangle t's corner at position w
  const bnAt = (t, w) => { const v = tv[t * 3 + cornerOf(t, w)], N = groups[tg[t]].nrm; return [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]; };
  const sameBn = (a, b, w) => { const x = bnAt(a, w), y = bnAt(b, w); return Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) < 2e-3; };
  const join = (a, b, w, o) => {
    if (tdom[a] !== tdom[b] || tmode[a] === M_FLAT || tmode[b] === M_FLAT || (tflag[a] | tflag[b]) & F_HARD) return false;
    if (tf[a] === tf[b]) return true;
    if ((tflag[a] | tflag[b]) & F_ZERO) return false; // crease 0: every edge hard, bevel strips included
    const d = dotT(a, b);
    if (d >= Math.max(tcos[a], tcos[b])) return true;
    // a bevel softens its own part's edges only: where a union or a neighbour meets it, the crease decides
    if ((tflag[a] | tflag[b]) & F_SOFT && d >= SOFT_COS && tpid[a] === tpid[b]) return true;
    return !(tflag[a] & F_EXPLICIT) && !(tflag[b] & F_EXPLICIT) && d > ROUND_COS && sameBn(a, b, w) && sameBn(a, b, o);
  };
  const outN = new Float64Array(T * 9).fill(NaN);
  const flatN = new Float64Array(faces.length * 3);
  let split = 0;
  const find = (p, i) => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; };
  for (let w = 0; w < W; w++) {
    const { m, k } = pairsAt(w);
    for (let j = 0; j < m; j++) { lpar[j] = j; hpar[j] = j; }
    for (let a = 0; a < k;) {
      let b = a + 1;
      while (b < k && lo[lord[b]] === lo[lord[a]]) b++;
      const o = lo[lord[a]];
      for (let x = a; x < b; x++) for (let y = x + 1; y < b; y++) {
        const jx = lt[lord[x]], jy = lt[lord[y]], t1 = ltri[jx], t2 = ltri[jy];
        if (jx === jy || !join(t1, t2, w, o)) continue;
        const r1 = find(lpar, jx), r2 = find(lpar, jy);
        if (r1 !== r2) lpar[r1] = r2;
        // flat (non-bevel) faces joined directly: one flat group
        if (!(tflag[t1] & F_SOFT) && !(tflag[t2] & F_SOFT)) { const h1 = find(hpar, jx), h2 = find(hpar, jy); if (h1 !== h2) hpar[h1] = h2; }
      }
      a = b;
    }
    // coplanar pieces of one face round w join even without a shared edge: a boolean's T-junctions
    // (a vertex on another triangle's edge) break the edge links between the pieces of a cut face
    for (let x = 0; x < m; x++) for (let y = x + 1; y < m; y++) {
      const t1 = ltri[x], t2 = ltri[y];
      if (tdom[t1] !== tdom[t2] || tmode[t1] === M_FLAT || tmode[t2] === M_FLAT || (tflag[t1] | tflag[t2]) & F_HARD || dotT(t1, t2) < FLAT_COS) continue;
      const r1 = find(lpar, x), r2 = find(lpar, y);
      if (r1 !== r2) lpar[r1] = r2;
      if (!(tflag[t1] & F_SOFT) && !(tflag[t2] & F_SOFT)) { const h1 = find(hpar, x), h2 = find(hpar, y); if (h1 !== h2) hpar[h1] = h2; }
    }
    // common case without allocations: one fan with at most one flat group
    let one = true, h0 = -1;
    const r0 = find(lpar, 0);
    for (let j = 0; j < m && one; j++) { if (find(lpar, j) !== r0) one = false; else if (!(tflag[ltri[j]] & F_SOFT)) { const h = find(hpar, j); if (h0 < 0) h0 = h; else if (h !== h0) one = false; } }
    if (one) { writePart(ltri.subarray(0, m), w); continue; }
    // fans: members by root
    const fans = new Map();
    for (let j = 0; j < m; j++) { const r = find(lpar, j); let L = fans.get(r); if (!L) fans.set(r, (L = [])); L.push(j); }
    if (fans.size > 1) split++;
    for (const fan of fans.values()) {
      // flat groups inside the fan: directly joined flat faces, then groups whose normals pass the crease
      const hard = fan.filter((j) => !(tflag[ltri[j]] & F_SOFT));
      let parts = [fan];
      if (hard.length > 1) {
        const roots = [...new Set(hard.map((j) => find(hpar, j)))];
        if (roots.length > 1) {
          const G = roots.map((r) => ({ members: hard.filter((j) => find(hpar, j) === r) }));
          for (const gr of G) { gr.n = fanNormal(gr.members.map((j) => ltri[j]), w); gr.cos = Math.max(...gr.members.map((j) => tcos[ltri[j]])); }
          // merge groups that pass the crease against each other
          for (let i = 0; i < G.length; i++) for (let q = i + 1; q < G.length; q++) {
            if (!G[i].members.length || !G[q].members.length) continue;
            const d = G[i].n[0] * G[q].n[0] + G[i].n[1] * G[q].n[1] + G[i].n[2] * G[q].n[2];
            if (d >= Math.max(G[i].cos, G[q].cos)) { G[i].members.push(...G[q].members); G[q].members = []; G[i].n = fanNormal(G[i].members.map((j) => ltri[j]), w); G[i].cos = Math.max(G[i].cos, G[q].cos); q = i; }
          }
          const live = G.filter((gr) => gr.members.length);
          if (live.length > 1) {
            split++;
            // each bevel face goes to the flat group it is closest to
            const out = live.map((gr) => [...gr.members]);
            for (const j of fan) {
              if (!(tflag[ltri[j]] & F_SOFT)) continue;
              let best = 0, bd = -2;
              live.forEach((gr, gi2) => { const t = ltri[j], d = tn[t * 3] * gr.n[0] + tn[t * 3 + 1] * gr.n[1] + tn[t * 3 + 2] * gr.n[2]; if (d > bd) { bd = d; best = gi2; } });
              out[best].push(j);
            }
            parts = out;
          }
        }
      }
      for (const part of parts) writePart(part.map((j) => ltri[j]), w);
    }
  }
  function writePart(tris, w) {
    const N = fanNormal(tris, w), hasHard = tris.some((t) => !(tflag[t] & F_SOFT));
    for (const t of tris) {
      if (tmode[t] === M_FLAT) { for (let q = 0; q < 3; q++) if (tw[t * 3 + q] === w) outN[t * 9 + q * 3] = Infinity; continue; }
      let r = N;
      const d = tn[t * 3] * N[0] + tn[t * 3 + 1] * N[1] + tn[t * 3 + 2] * N[2];
      if (tflag[t] & F_SOFT) {
        // a soft face turned far from the flat faces it borders (a shading-only soft edge on a wall
        // between two caps) takes the halfway normal, so it never interpolates through zero
        if (hasHard && d < 0.5) r = unit(N[0] + tn[t * 3], N[1] + tn[t * 3 + 1], N[2] + tn[t * 3 + 2]);
      } else if (d < POLE_COS && !(tflag[t] & F_EXPLICIT)) {
        // a pole (cone tip): many faces meet at a point and the average points away from all of them;
        // each keeps the builder's normal there (the slanted side normal), else its own face normal
        const bn = bnAt(t, w), bl = Math.hypot(bn[0], bn[1], bn[2]) || 1, bd = (tn[t * 3] * bn[0] + tn[t * 3 + 1] * bn[1] + tn[t * 3 + 2] * bn[2]) / bl;
        r = bd > POLE_COS ? [bn[0] / bl, bn[1] / bl, bn[2] / bl] : [tn[t * 3], tn[t * 3 + 1], tn[t * 3 + 2]];
      }
      // every corner at w (a sliver can have two corners within the weld tolerance)
      for (let q = 0; q < 3; q++) if (tw[t * 3 + q] === w) { const o = t * 9 + q * 3; outN[o] = r[0]; outN[o + 1] = r[1]; outN[o + 2] = r[2]; }
    }

  }
  function fanNormal(tris, w) {
    let use = tris.filter((t) => !(tflag[t] & F_SOFT));
    if (!use.length) use = tris;
    const fw = use.some((t) => tmode[t] === M_FW);
    if (fw) {
      // face_weighted: only the largest flat regions (area >= half the largest) count, by corner angle
      let big = 0;
      for (const t of use) big = Math.max(big, regionArea(t));
      use = use.filter((t) => regionArea(t) >= big * 0.5);
    }
    let sx = 0, sy = 0, sz = 0;
    for (const t of use) {
      // weight: the flat region's area (a boolean's slivers count as the face they came from) x corner angle
      const wt = (fw ? 1 : regionArea(t)) * tang[t * 3 + cornerOf(t, w)];
      sx += tn[t * 3] * wt; sy += tn[t * 3 + 1] * wt; sz += tn[t * 3 + 2] * wt;
    }
    if (Math.hypot(sx, sy, sz) < 1e-12) for (const t of tris) { sx += tn[t * 3] * ta[t]; sy += tn[t * 3 + 1] * ta[t]; sz += tn[t * 3 + 2] * ta[t]; }
    return unit(sx, sy, sz);
  }
  // ---- write: flat faces take their face's (area-weighted) normal; others the fan normal
  for (let t = 0; t < T; t++) if (tmode[t] === M_FLAT) { const f = tf[t]; flatN[f * 3] += tn[t * 3] * ta[t]; flatN[f * 3 + 1] += tn[t * 3 + 1] * ta[t]; flatN[f * 3 + 2] += tn[t * 3 + 2] * ta[t]; }
  for (let t = 0; t < T; t++) {
    const N = groups[tg[t]].nrm;
    for (let q = 0; q < 3; q++) {
      const o = t * 9 + q * 3;
      let x = outN[o], y = outN[o + 1], z = outN[o + 2];
      if (Number.isNaN(x)) continue;
      if (x === Infinity) { const f = tf[t]; [x, y, z] = unit(flatN[f * 3], flatN[f * 3 + 1], flatN[f * 3 + 2]); }
      const v = tv[t * 3 + q];
      N[v * 3] = x; N[v * 3 + 1] = y; N[v * 3 + 2] = z;
    }
  }
  // vertices no kept triangle uses (only zero-area slivers, or none: a boolean's T-junction points): take
  // the normal written at the same position for the same face, else the same group and facing
  for (let k = 0; k < degen.length; k += 2) {
    const gi = degen[k], fi = degen[k + 1], g = groups[gi], ids = vid[gi], fr = faces[fi];
    for (let v = fr.v; v < fr.v + fr.vc; v++) {
      if (ids[v] >= 0) continue; // shared with a written triangle
      const x = g.pos[v * 3], y = g.pos[v * 3 + 1], z = g.pos[v * 3 + 2], fx = x / cs, fy = y / cs, fz = z / cs, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      const sx = fx - ix < 0.5 ? -1 : 1, sy = fy - iy < 0.5 ? -1 : 1, sz = fz - iz < 0.5 ? -1 : 1;
      let w = -1;
      for (let q = 0; q < 8 && w < 0; q++) for (let it = grid.first(ix + (q & 1 ? sx : 0), iy + (q & 2 ? sy : 0), iz + (q & 4 ? sz : 0)); it >= 0; it = grid.next[it]) if (Math.abs(wx[it] - x) <= tol && Math.abs(wy[it] - y) <= tol && Math.abs(wz[it] - z) <= tol) { w = it; break; }
      if (w < 0) continue;
      const fn = faces[fi].n;
      let best = -1, bs = -Infinity;
      for (let j = off[w]; j < off[w + 1]; j++) {
        const c = inc[j], t = (c / 3) | 0, s = (tf[t] === fi ? 10 : 0) + (tg[t] === gi ? 1 : 0) + tn[t * 3] * fn[0] + tn[t * 3 + 1] * fn[1] + tn[t * 3 + 2] * fn[2];
        if (s > bs) { bs = s; best = c; }
      }
      if (best < 0) continue;
      const t = (best / 3) | 0, N = groups[tg[t]].nrm, u = tv[best];
      g.nrm[v * 3] = N[u * 3]; g.nrm[v * 3 + 1] = N[u * 3 + 1]; g.nrm[v * 3 + 2] = N[u * 3 + 2];
    }
  }
  alignOverlays(mesh, groups, T, tg, tv, tn);
  return { mode: mode0, crease: crease0, positions: W, split_positions: split, triangles: T };
}

/**
 * Overlay (decal) shells sit a lift above base faces: each overlay vertex takes the final normal of the
 * nearest base triangle corner that faces the same way (within 2 internal units), so a decal on a
 * bevel or a rounded surface shades like the surface under it.
 */
function alignOverlays(mesh, groups, T, tg, tv, tn) {
  const ovs = [...mesh.groups.values()].filter((g) => g.overlay && g.pos.length);
  if (!ovs.length || !T) return;
  const cell = 1;
  const grid = new Grid(T * 3);
  const cpos = new Float64Array(T * 9);
  for (let c = 0; c < T * 3; c++) {
    const t = (c / 3) | 0, g = groups[tg[t]], v = tv[c];
    const x = g.pos[v * 3], y = g.pos[v * 3 + 1], z = g.pos[v * 3 + 2];
    cpos[c * 3] = x; cpos[c * 3 + 1] = y; cpos[c * 3 + 2] = z;
    grid.add(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell), c);
  }
  for (const og of ovs) {
    for (let i = 0; i < og.pos.length / 3; i++) {
      const x = og.pos[i * 3], y = og.pos[i * 3 + 1], z = og.pos[i * 3 + 2], ox = og.nrm[i * 3], oy = og.nrm[i * 3 + 1], oz = og.nrm[i * 3 + 2];
      const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);
      let best = -1, bs = Infinity;
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
        for (let c = grid.first(ix + dx, iy + dy, iz + dz); c >= 0; c = grid.next[c]) {
          const t = (c / 3) | 0, facing = tn[t * 3] * ox + tn[t * 3 + 1] * oy + tn[t * 3 + 2] * oz;
          if (facing < 0.7) continue;
          // nearest corner; at one position the face turned most like the decal's own face
          const d = Math.hypot(cpos[c * 3] - x, cpos[c * 3 + 1] - y, cpos[c * 3 + 2] - z) - facing * 1e-6;
          if (d < bs) { bs = d; best = c; }
        }
      }
      if (best < 0 || bs > 2) continue;
      const t = (best / 3) | 0, N = groups[tg[t]].nrm, v = tv[best];
      og.nrm[i * 3] = N[v * 3]; og.nrm[i * 3 + 1] = N[v * 3 + 1]; og.nrm[i * 3 + 2] = N[v * 3 + 2];
    }
  }
}

function unit(x, y, z) { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }
/** Angle between two edge vectors from one corner. */
function corner(ax, ay, az, bx, by, bz) {
  const la = Math.sqrt(ax * ax + ay * ay + az * az), lb = Math.sqrt(bx * bx + by * by + bz * bz);
  if (!(la > 0 && lb > 0)) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb))));
}
