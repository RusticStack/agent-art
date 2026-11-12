// liner (T1): a lining skin lofted through cross-section rings along z, the inside of a hull room. Each station is a
// closed outline [[x, y], ..] at its z (the same point count on every station). The given outline is the INNER face
// (it faces into the room); the outer face is that outline pushed out by t in the section plane; the ends are closed
// by rings, so the liner is a closed solid that booleans can cut (doors, windows, hatches). solid:true builds only the
// outer outline's volume (a cavity cutter: it hollows a hull to the liner's back face).
import { Mesh } from '../model/mesh.js';
import { uvFace } from '../model/faces.js';
import { triangulate } from '../poly2d.js';
import { UNITS_PER_METRE } from '../model/style.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (v) => { const l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : null; };
const area2 = (P) => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

/** A closed 2D outline pushed out by d, one number or one per point (counter-clockwise or not; corners use the averaged edge normal). */
export function pushOut(P, d0) {
  const n = P.length, sgn = area2(P) >= 0 ? 1 : -1;
  return P.map((p, i) => {
    const d = Array.isArray(d0) ? d0[i] : d0;
    const a = P[(i + n - 1) % n], b = P[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const nx = (e1[1] / l1 + e2[1] / l2) * sgn, ny = (-e1[0] / l1 - e2[0] / l2) * sgn, l = Math.hypot(nx, ny);
    return l > 1e-9 ? [p[0] + (nx / l) * d, p[1] + (ny / l) * d] : [p[0], p[1]];
  });
}
/** Outward unit normals (in the section plane) of a closed 2D outline, the ones pushOut moves along. */
export function outNormals(P) {
  const n = P.length, sgn = area2(P) >= 0 ? 1 : -1;
  return P.map((p, i) => {
    const a = P[(i + n - 1) % n], b = P[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
    const nx = (e1[1] / l1 + e2[1] / l2) * sgn, ny = (-e1[0] / l1 - e2[0] / l2) * sgn, l = Math.hypot(nx, ny);
    return l > 1e-9 ? [nx / l, ny / l] : [0, 0];
  });
}
/**
 * K1 (T1 gap): the in-plane offset that keeps a thickness d along the TRUE surface normal of a skin lofted through
 * sections. A section that grows or shrinks along z by s metres per metre (measured along its own normal) has a
 * surface tilted out of the section plane, and a parallel surface d away sits d * sqrt(1 + s^2) away within the
 * section. prev / next: the same outline (same point count) at z - dz0 and z + dz1 (null at an end).
 * -> one in-plane offset per point (d where the skin runs straight along z; at most 3 d).
 */
export function slopeOffsets(P, d, prev, next, dz0, dz1) {
  const N = outNormals(P);
  return P.map((p, i) => {
    const a = prev && prev.length === P.length ? prev[i] : p, b = next && next.length === P.length ? next[i] : p;
    const dz = (prev && prev.length === P.length ? dz0 : 0) + (next && next.length === P.length ? dz1 : 0);
    if (!(dz > 1e-9)) return d;
    const s = ((b[0] - a[0]) * N[i][0] + (b[1] - a[1]) * N[i][1]) / dz;
    return s === 0 ? d : d * Math.min(3, Math.sqrt(1 + s * s));
  });
}

export function liner(a, ctx) {
  const U = UNITS_PER_METRE, oct = Array.from({ length: 8 }, (_, i) => [Math.cos((i + 0.5) * Math.PI / 4) * 0.8 * U, (1 + Math.sin((i + 0.5) * Math.PI / 4) * 0.8) * U]);
  const S = a.stations ?? [{ z: 0, points: oct }, { z: 2 * U, points: oct }]; // with no options: a 2 m octagonal tunnel lining
  if (!Array.isArray(S) || S.length < 2) throw new Error('liner needs stations:[{z, points:[[x,y],..]}, ..] (two or more cross-sections along z, the same point count on each)');
  const M = S[0]?.points?.length;
  if (!(M >= 3) || S.some((s) => !s || !Number.isFinite(Number(s.z)) || !Array.isArray(s.points) || s.points.length !== M)) throw new Error(`liner stations must each be {z, points} with the same point count (${M ?? 0} on the first, 3 or more)`);
  const st = [...S].sort((p, q) => p.z - q.z);
  const t = Number(a.t ?? 1.28);
  if (!(t > 0)) throw new Error('liner t must be > 0 (the lining thickness, metres)');
  const tex = ctx.tex(a.texture ?? a.color ?? '#9aa0a8'), m = new Mesh();
  const inner = st.map((s) => s.points.map(([x, y]) => [x, y, s.z]));
  // K1: the lining keeps t along the true surface normal where the sections grow or shrink along z (true_normal:false = in the section plane)
  const outer = st.map((s, r) => pushOut(s.points, a.true_normal === false ? t : slopeOffsets(s.points, t, st[r - 1]?.points ?? null, st[r + 1]?.points ?? null, r > 0 ? s.z - st[r - 1].z : 0, r + 1 < st.length ? st[r + 1].z - s.z : 0)).map(([x, y]) => [x, y, s.z]));
  const ctr = st.map((s) => { const c = s.points.reduce((u, p) => [u[0] + p[0] / M, u[1] + p[1] / M], [0, 0]); return c; });
  // one quad, facing toward (in = true) or away from the ring centre
  const quad = (Q, r, inward) => {
    const n = norm(cross(sub(Q[2], Q[0]), sub(Q[3], Q[1])));
    if (!n) return;
    const q = Q.reduce((u, p) => [u[0] + p[0] / 4, u[1] + p[1] / 4], [0, 0]), out = (q[0] - ctr[r][0]) * n[0] + (q[1] - ctr[r][1]) * n[1] >= 0;
    const nn = out === !inward ? n : n.map((v) => -v);
    const f = m.face(tex, Q, nn, uvFace(Q, nn, tex, true), nn, 1);
    f.hard = true;
  };
  const solid = !!a.solid, R = st.length;
  for (let r = 0; r + 1 < R; r++) for (let i = 0; i < M; i++) {
    const j = (i + 1) % M;
    quad([outer[r][i], outer[r][j], outer[r + 1][j], outer[r + 1][i]], r, false);
    if (!solid) quad([inner[r][i], inner[r][j], inner[r + 1][j], inner[r + 1][i]], r, true);
  }
  for (const [r, dz] of [[0, -1], [R - 1, 1]]) {
    const n = [0, 0, dz];
    if (solid) {
      const P = outer[r], tris = triangulate(P.map((p) => [p[0], p[1]]));
      if (tris.length) m.polygon(tex, P, n, uvFace(P, n, tex, true), tris, 1).hard = true;
    } else for (let i = 0; i < M; i++) {
      const j = (i + 1) % M, Q = [inner[r][i], inner[r][j], outer[r][j], outer[r][i]];
      m.face(tex, Q, n, uvFace(Q, n, tex, true), n, 1).hard = true;
    }
  }
  return m;
}
