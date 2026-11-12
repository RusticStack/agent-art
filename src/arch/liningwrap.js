// X1: bend wall detail onto a hull room's lining. Wall detail of a room inside a hull (panels, trims, drawn wall
// elevations) is built flat on a vertical plane x = x0 on the room's left (+x) or right (-x) side; lining_wrap moves
// every point sideways by how far the lining's inner face is from that plane at the point's height and station, so
// the detail sits on the curved lining. The part is first cut into slices along z and y (`step` apart) so a long or
// tall plate bends with the lining instead of cutting a chord across it; normals turn with the lining's slope.
// Part option lining_wrap:{liner:"<id of the room's liner part>", side:1|-1, x0, step?}, applied in model space after
// the part is placed (src/model/build.js), in internal units; the liner's stations give the lining.
const EXTRA = ['ao', 'uv1', 'uvd', 'dmg', 'vnode', 'skin', 'morphs'];
const lerp = (A, B, t, k) => { const out = new Array(k); for (let i = 0; i < k; i++) out[i] = A[i] + (B[i] - A[i]) * t; return out; };

/** The lining's inner face x on one side (s = 1: the largest x, -1: the smallest) of a closed ring at height y (clamped into the ring). */
export function ringX(P, y, s) {
  let y0 = Infinity, y1 = -Infinity;
  for (const p of P) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  const e = (y1 - y0) * 1e-4, c = Math.min(y1 - e, Math.max(y0 + e, y));
  let best = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if ((a[1] > c) === (b[1] > c)) continue;
    const x = a[0] + ((c - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
    if (best === null || (s > 0 ? x > best : x < best)) best = x;
  }
  return best ?? (s > 0 ? Math.max(...P.map((p) => p[0])) : Math.min(...P.map((p) => p[0])));
}
/** The lining's x at (z, y) between the stations (linear along z, as the liner is lofted). */
export function liningX(st, s, z, y) {
  if (z <= st[0].z) return ringX(st[0].points, y, s);
  if (z >= st[st.length - 1].z) return ringX(st[st.length - 1].points, y, s);
  let i = 0;
  while (i + 2 < st.length && st[i + 1].z < z) i++;
  const A = st[i], B = st[i + 1], t = (z - A.z) / (B.z - A.z || 1);
  return ringX(A.points, y, s) * (1 - t) + ringX(B.points, y, s) * t;
}

/** Cut every face of a mesh group set into slabs along s(v) (`step` apart), keeping face records. */
function slice(m, sOf, step) {
  for (const g of m.groups.values()) {
    const covered = g.faces ? g.faces.reduce((n, f) => n + f.ic, 0) === g.idx.length : false;
    if (!covered || EXTRA.some((k) => g[k])) continue; // no face records: points move only (below)
    const pos = [], nrm = [], uv = [], idx = [], faces = [];
    const V = (i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]];
    for (const f of g.faces) {
      const bySlab = new Map();
      for (let t = f.i; t < f.i + f.ic; t += 3) {
        const T = [V(g.idx[t]), V(g.idx[t + 1]), V(g.idx[t + 2])], S = T.map(sOf);
        const k0 = Math.floor(Math.min(...S) / step), k1 = Math.floor(Math.max(...S) / step - 1e-9);
        for (let k = k0; k <= Math.max(k0, k1); k++) {
          const lo = k * step, hi = (k + 1) * step;
          let poly = T.map((v, i) => ({ v, s: S[i] }));
          for (const [cut, keep] of [[lo, (s) => s >= lo - 1e-9], [hi, (s) => s <= hi + 1e-9]]) {
            const out = [];
            for (let i = 0; i < poly.length; i++) {
              const A = poly[i], B = poly[(i + 1) % poly.length], ia = keep(A.s), ib = keep(B.s);
              if (ia) out.push(A);
              if (ia !== ib) {
                const [P, Q] = A.s < B.s || (A.s === B.s && A.v[0] <= B.v[0]) ? [A, B] : [B, A];
                out.push({ v: lerp(P.v, Q.v, (cut - P.s) / (Q.s - P.s), 8), s: cut });
              }
            }
            poly = out;
            if (poly.length < 3) break;
          }
          if (poly.length < 3) continue;
          if (!bySlab.has(k)) bySlab.set(k, []);
          bySlab.get(k).push(poly);
        }
      }
      for (const [, polys] of [...bySlab.entries()].sort((x, y) => x[0] - y[0])) {
        const base = pos.length / 3, i0 = idx.length;
        let nv = 0;
        for (const poly of polys) {
          const b0 = base + nv;
          for (const { v } of poly) { pos.push(v[0], v[1], v[2]); nrm.push(v[3], v[4], v[5]); uv.push(v[6], v[7]); nv++; }
          for (let i = 1; i + 1 < poly.length; i++) idx.push(b0, b0 + i, b0 + i + 1);
        }
        faces.push({ ...f, v: base, vc: nv, i: i0, ic: idx.length - i0 });
      }
    }
    g.pos = pos; g.nrm = nrm; g.uv = uv; g.idx = idx; g.faces = faces;
  }
}

/** Bend mesh m (in place) onto the lining. W = {side, x0, step}; st = the liner's stations (internal units). -> {moved} */
export function liningWrapMesh(m, W, st) {
  const s = W.side >= 0 ? 1 : -1, x0 = Number(W.x0), step = Number(W.step) > 0 ? Number(W.step) : 1;
  const S = [...st].filter((q) => q && Array.isArray(q.points) && q.points.length >= 3).sort((a, b) => a.z - b.z);
  if (S.length < 2) return { moved: 0 };
  slice(m, (v) => v[2], step);
  slice(m, (v) => v[1], step);
  const dy = step * 0.25;
  let moved = 0;
  for (const g of m.groups.values()) {
    const n = g.pos.length / 3;
    for (let i = 0; i < n; i++) {
      const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2];
      g.pos[i * 3] = x + liningX(S, s, z, y) - x0;
      // the lining's slope here: dX/dy turns the normal about z (a wall leaning in toward the roof shades as one)
      const d = (liningX(S, s, z, y + dy) - liningX(S, s, z, y - dy)) / (2 * dy), L = Math.hypot(1, d), c = 1 / L, sn = -d / L;
      const nx = g.nrm[i * 3], ny = g.nrm[i * 3 + 1];
      g.nrm[i * 3] = nx * c - ny * sn; g.nrm[i * 3 + 1] = nx * sn + ny * c;
      moved++;
    }
    if (g.faces) for (const f of g.faces) if (f.n) {
      let cx = 0, cy = 0, cz = 0;
      for (let v = f.v; v < f.v + f.vc; v++) { cx += g.pos[v * 3]; cy += g.pos[v * 3 + 1]; cz += g.pos[v * 3 + 2]; }
      const k = f.vc || 1, d = (liningX(S, s, cz / k, cy / k + dy) - liningX(S, s, cz / k, cy / k - dy)) / (2 * dy), L = Math.hypot(1, d), c = 1 / L, sn = -d / L;
      f.n = [f.n[0] * c - f.n[1] * sn, f.n[0] * sn + f.n[1] * c, f.n[2]];
    }
  }
  return { moved };
}
