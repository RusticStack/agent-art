// T2 (H6): hull skin detail that runs off the skin or spans two masses. The outline's sheet (sheet2) is projected onto
// the skin; triangles whose corners all hit one continuous surface are kept and grouped into pieces (one per mass under
// the outline); each piece becomes a closed solid: the kept triangles offset along the skin normal (top and bottom) and
// straight walls on the piece's open edges. A clipped piece has no bevel, steps, slats or glazing (the note says so);
// its edge where the skin ends is stepped at the layer step.
import { Mesh } from './mesh.js';
import { uvFace } from './faces.js';
import { sheet2 } from './skindetail.js';

const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const unit3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-12 ? mul3(a, 1 / l) : null; };
const off = (h, d) => add3(h.q, mul3(h.n, d));

/**
 * Pieces of an outline on the skin. -> {sh, H, pieces:[[tri index..]], kept (0..1 of the outline's area)} or {miss}.
 * A triangle is kept when its three corners hit and lie within gapMax of each other along the ray; pieces are the
 * kept triangles joined across shared edges. Pieces under minShare of the kept area are dropped.
 */
export function skinPieces(outer, holes, hit, o, minShare = 0.03) {
  const ax = hit.ax, sh = sheet2(outer, holes, o.step);
  const H = sh.V.map(hit);
  const A = (t) => { const [a, b, c] = t.map((i) => sh.V[i]); return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2; };
  let total = 0;
  const keep = [];
  sh.T.forEach((t, ti) => {
    total += A(t);
    if (t.some((i) => !H[i])) return;
    const d = t.map((i) => H[i].q[ax.d]);
    if (Math.max(...d) - Math.min(...d) > o.gapMax) return;
    keep.push(ti);
  });
  if (!keep.length) return { miss: 'nothing of the skin under it' };
  const edge = new Map(), set = new Set(keep);
  for (const ti of keep) { const t = sh.T[ti]; for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`; const L = edge.get(key); if (L) L.push(ti); else edge.set(key, [ti]); } }
  const comp = new Map(), pieces = [];
  for (const ti of keep) {
    if (comp.has(ti)) continue;
    const list = [], stack = [ti];
    comp.set(ti, pieces.length);
    while (stack.length) {
      const x = stack.pop(); list.push(x);
      const t = sh.T[x];
      for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`; for (const y of edge.get(key)) if (y !== x && set.has(y) && !comp.has(y)) { comp.set(y, pieces.length); stack.push(y); } }
    }
    pieces.push(list.sort((p, q) => p - q));
  }
  const areaOf = (L) => L.reduce((s, ti) => s + A(sh.T[ti]), 0);
  const keptArea = keep.reduce((s, ti) => s + A(sh.T[ti]), 0);
  const big = pieces.filter((L) => areaOf(L) >= minShare * keptArea);
  return { sh, H, pieces: big, kept: total > 0 ? keptArea / total : 0 };
}

/**
 * One closed solid over a piece: top = the kept triangles offset by top (internal units along the skin normal), bottom
 * offset by bot, walls on the open edges (outward = the right-hand side of the edge in the counter-clockwise sheet).
 * opts {tex:{top, bottom, wall}, nm?:"flat"|"smooth", crease?}
 */
export function pieceSolid(sh, H, tris, bot, top, ax, tex) {
  const m = new Mesh();
  const tri = (t, P, N, out, hard) => { const n = unit3(out); if (!n) return; const f = m.face(t, P, N ?? [n, n, n], uvFace(P, n, t, true), n, 1); if (hard) f.hard = true; else f.nm = 'source'; };
  const cnt = new Map();
  for (const ti of tris) {
    const t = sh.T[ti];
    const Nt = t.map((i) => H[i].n), Nb = Nt.map((n) => mul3(n, -1));
    tri(tex.top, t.map((i) => off(H[i], top)), Nt, add3(add3(Nt[0], Nt[1]), Nt[2]), false);
    tri(tex.bottom ?? tex.top, t.map((i) => off(H[i], bot)), Nb, add3(add3(Nb[0], Nb[1]), Nb[2]), true);
    for (let q = 0; q < 3; q++) { const a = t[q], b = t[(q + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`; cnt.set(key, (cnt.get(key) || 0) + 1); }
  }
  for (const ti of tris) {
    const t = sh.T[ti];
    for (let q = 0; q < 3; q++) {
      const a = t[q], b = t[(q + 1) % 3], key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (cnt.get(key) !== 1) continue;
      const e = [sh.V[b][0] - sh.V[a][0], sh.V[b][1] - sh.V[a][1]], o = [0, 0, 0]; o[ax.u] = e[1]; o[ax.v] = -e[0];
      const A0 = off(H[a], bot), B0 = off(H[b], bot), A1 = off(H[a], top), B1 = off(H[b], top);
      tri(tex.wall, [A0, B0, B1], null, o, true);
      tri(tex.wall, [A0, B1, A1], null, o, true);
    }
  }
  return m;
}
