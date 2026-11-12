// Hull layers (V3b, build_hull layers): blueprint paths of the top / side / front views projected onto a built hull
// along the view axis, so plates, recess panels and linework follow a curved or faceted skin.
//   add  -> a plate of thickness t standing lift above the skin (custom normals: it shades like the skin)
//   cut  -> a recess panel: a dark inset sheet flush with the skin, its rim a thin raised lip (structure paths drawn
//           inside it at a higher layer stand on it)
//   line -> a thin strip (seam, vent slot, marking, glow strip)
// The path's depth picks the face: the skin is hit by a ray coming from the end of the depth range farther from 0
// (top view depth [1, 3] = the upper skin; side view [0.5, 6] = the +x flank; front view [-8, -6] = the rear);
// mirror:true repeats it on the opposite face (the -x flank, the underside, the front).
import { Mesh } from './mesh.js';
import { soupOf, TriBVH, triNormal } from '../meshkit.js';
import { triangulate } from '../poly2d.js';
import { loopPoints, pathDepth, VIEW_AXES } from './bpread.js';
import { uvFace } from './faces.js';

const area2 = (P) => { let a = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) a += P[j][0] * P[i][1] - P[i][0] * P[j][1]; return a / 2; };

/** Triangulate a loop, then split every triangle n x n (n from the longest edge and the step g). */
function fineTris(P, g) {
  let L = P;
  if (area2(L) < 0) L = L.slice().reverse();
  const T = triangulate(L);
  let maxE = 0;
  for (const [a, b, c] of T) for (const [p, q] of [[a, b], [b, c], [c, a]]) maxE = Math.max(maxE, Math.hypot(L[p][0] - L[q][0], L[p][1] - L[q][1]));
  const n = Math.max(1, Math.min(10, Math.ceil(maxE / g)));
  const out = [];
  for (const [a, b, c] of T) {
    const A = L[a], B = L[b], C = L[c];
    const at = (i, j) => { const s = i / n, t = j / n; return [A[0] + (B[0] - A[0]) * s + (C[0] - A[0]) * t, A[1] + (B[1] - A[1]) * s + (C[1] - A[1]) * t]; };
    for (let i = 0; i < n; i++) for (let j = 0; i + j < n; j++) {
      out.push([at(i, j), at(i + 1, j), at(i, j + 1)]);
      if (i + j + 1 < n) out.push([at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]);
    }
  }
  return { tris: out, loop: L };
}

/**
 * Project the given paths of one view onto the hull mesh (internal units). paths: blueprint paths (add | cut | line)
 * with depth. o: {k (units per metre), t, lift, step, tex(path, role)}. -> {mesh, placed, missed}
 */
export function projectLayers(hull, view, paths, o) {
  const ax = VIEW_AXES[view], k = o.k;
  const S = soupOf(hull);
  const bvh = new TriBVH(S.P, S.T);
  const out = new Mesh();
  let placed = 0;
  const missed = [];
  for (const p of paths) {
    const dep = pathDepth(p);
    if (!dep) { missed.push(`${p.id}: no depth (give depth:[d0, d1] on the side of the skin it sits on)`); continue; }
    const op = p.op ?? 'add';
    const t = (op === 'line' ? Number(p.t ?? o.t_line ?? 0.006) : op === 'cut' ? 0.002 : Number(p.t ?? o.t ?? 0.03)) * k;
    const lift = Number(p.lift ?? o.lift ?? (op === 'line' ? 0.004 : 0.006)) * k;
    const s0 = Math.abs(dep[1]) >= Math.abs(dep[0]) ? -1 : 1;
    const sides = p.mirror ? [[dep[0], dep[1], s0], [-dep[1], -dep[0], -s0]] : [[dep[0], dep[1], s0]];
    const { tris, loop } = fineTris(loopPoints(p.pts, `${view} ${p.id}`), Number(o.step ?? 0.25));
    let hitAny = false;
    for (const [d0, d1, sgn] of sides) {
      const dir = [0, 0, 0]; dir[ax.d] = sgn;
      const len = Math.abs(d1 - d0) * k + 1.0 * k;
      const startD = sgn < 0 ? Math.max(d0, d1) * k + 0.5 * k : Math.min(d0, d1) * k - 0.5 * k;
      const cache = new Map();
      const hit = (uv) => {
        const key = `${uv[0].toFixed(5)},${uv[1].toFixed(5)}`;
        if (cache.has(key)) return cache.get(key);
        const org = [0, 0, 0]; org[ax.u] = uv[0] * k; org[ax.v] = uv[1] * k; org[ax.d] = startD;
        let best = Infinity, bt = -1;
        bvh.ray(org, dir, len, (tri, tt) => { if (tt < best) { best = tt; bt = tri; } });
        let r = null;
        if (bt >= 0) {
          let n = triNormal(S.P, S.T, bt); const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
          if (n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] > 0) n = n.map((x) => -x);
          r = { q: [org[0] + dir[0] * best, org[1] + dir[1] * best, org[2] + dir[2] * best], n };
        }
        cache.set(key, r);
        return r;
      };
      const tex = o.tex(p, op);
      // two neighbouring samples that land on different surfaces (a step along the ray much longer than the step
      // across) are not joined: a plate never bridges a gap between two masses
      const gapMax = 2.5 * Number(o.step ?? 0.25) * k;
      const jump = (x, y) => Math.abs((x.q[ax.d] - y.q[ax.d])) > gapMax;
      const up = (h, a) => [h.q[0] + h.n[0] * a, h.q[1] + h.n[1] * a, h.q[2] + h.n[2] * a];
      let any = false;
      for (const tri of tris) {
        const H = tri.map(hit);
        if (H.some((x) => !x)) continue;
        if (jump(H[0], H[1]) || jump(H[1], H[2]) || jump(H[2], H[0])) continue;
        any = true;
        const Q = H.map((h) => up(h, lift + t)), N = H.map((h) => h.n);
        const nom = [0, 1, 2].map((q) => N[0][q] + N[1][q] + N[2][q]);
        const f = out.face(tex, Q, N, uvFace(Q, nom, tex, true), nom, 1);
        f.nm = 'source';
      }
      if (!any) continue;
      hitAny = true;
      // side walls along the outline (resampled at the same step), hard
      const step = Number(o.step ?? 0.25);
      const ring = [];
      for (let i = 0; i < loop.length; i++) {
        const A = loop[i], B = loop[(i + 1) % loop.length], n = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) / step));
        for (let s = 0; s < n; s++) ring.push([A[0] + ((B[0] - A[0]) * s) / n, A[1] + ((B[1] - A[1]) * s) / n]);
      }
      for (let i = 0; i < ring.length; i++) {
        const a = hit(ring[i]), b = hit(ring[(i + 1) % ring.length]);
        if (!a || !b || jump(a, b)) continue;
        const Q = [up(a, -0.004 * k), up(b, -0.004 * k), up(b, lift + t), up(a, lift + t)];
        const e = [Q[1][0] - Q[0][0], Q[1][1] - Q[0][1], Q[1][2] - Q[0][2]], nn = [(a.n[0] + b.n[0]) / 2, (a.n[1] + b.n[1]) / 2, (a.n[2] + b.n[2]) / 2];
        // outward: edge x skin normal points away from a counter-clockwise outline (the projection may flip it)
        let w = [e[1] * nn[2] - e[2] * nn[1], e[2] * nn[0] - e[0] * nn[2], e[0] * nn[1] - e[1] * nn[0]];
        const mid = [(ring[i][0] + ring[(i + 1) % ring.length][0]) / 2, (ring[i][1] + ring[(i + 1) % ring.length][1]) / 2];
        const c = loop.reduce((s, q) => [s[0] + q[0] / loop.length, s[1] + q[1] / loop.length], [0, 0]);
        const away = [0, 0, 0]; away[ax.u] = mid[0] - c[0]; away[ax.v] = mid[1] - c[1];
        if (w[0] * away[0] + w[1] * away[1] + w[2] * away[2] < 0) w = w.map((x) => -x);
        const f = out.face(o.tex(p, op === 'cut' ? 'rim' : op), Q, w, uvFace(Q, w, tex, true), w, 1);
        f.hard = true;
      }
    }
    if (hitAny) placed++; else missed.push(`${p.id}: nothing of the skin under it (check its ${'xyz'[ax.d]} depth and that it lies over the hull)`);
  }
  return { mesh: out, placed, missed };
}
