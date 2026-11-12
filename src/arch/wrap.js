// T3 (B5): bend a built part onto an arc (curved facades). A part drawn straight along the tangent line of an arc (from
// its start point, along dir) is cut into slices `step` long along that line and every point (s along, w out from the
// centre, y) goes to the arc: angle s / R, radius R + w. Slices stay planar, so faces keep crisp facets; normals turn
// with the arc. Part option arc_wrap:{c:[x,z] (centre), from:[x,z] (where the straight drawing starts on the arc),
// dir:[dx,dz] (the drawing's +u there), step? (slice length; default R x 6 deg)}, applied in model space after the part
// is placed (src/model/build.js), in the model's internal units.
const EXTRA = ['ao', 'uv1', 'uvd', 'dmg', 'vnode', 'skin', 'morphs'];

/** Normalised wrap frame (internal units). Throws with the fix. */
export function wrapFrame(w) {
  const bad = () => new Error('arc_wrap must be {c:[x,z] centre, from:[x,z] start on the arc, dir:[dx,dz] the drawing\'s +u there, step?:m}');
  if (!w || typeof w !== 'object' || !Array.isArray(w.c) || !Array.isArray(w.from) || !Array.isArray(w.dir)) throw bad();
  const c = w.c.map(Number), a = w.from.map(Number), dir = w.dir.map(Number);
  if (![...c, ...a, ...dir].every(Number.isFinite)) throw bad();
  const r0 = [a[0] - c[0], a[1] - c[1]], R = Math.hypot(...r0);
  if (!(R > 1e-6)) throw new Error('arc_wrap: from must lie off the centre (the arc radius is their distance)');
  const ru = [r0[0] / R, r0[1] / R];
  // the tangent at the start: perpendicular to the radius, on the side dir points to
  let d = [-ru[1], ru[0]];
  if (d[0] * dir[0] + d[1] * dir[1] < 0) d = [ru[1], -ru[0]];
  const step = Number(w.step) > 0 ? Number(w.step) : R * (6 * Math.PI / 180);
  return { c, a, ru, d, R, step };
}
const lerp = (A, B, t, k) => { const out = new Array(k); for (let i = 0; i < k; i++) out[i] = A[i] + (B[i] - A[i]) * t; return out; };

/** Bend mesh m (in place) onto the arc of frame F. -> {slices} */
export function wrapMesh(m, F) {
  const sOf = (x, z) => (x - F.a[0]) * F.d[0] + (z - F.a[1]) * F.d[1];
  const place = (p) => {
    const s = sOf(p[0], p[2]), w = (p[0] - F.a[0]) * F.ru[0] + (p[2] - F.a[1]) * F.ru[1], ph = s / F.R, cs = Math.cos(ph), sn = Math.sin(ph);
    const rad = [F.ru[0] * cs + F.d[0] * sn, F.ru[1] * cs + F.d[1] * sn], r = F.R + w;
    return [F.c[0] + rad[0] * r, p[1], F.c[1] + rad[1] * r];
  };
  const turn = (n, s) => {
    const ph = s / F.R, cs = Math.cos(ph), sn = Math.sin(ph), nw = n[0] * F.ru[0] + n[2] * F.ru[1], ns = n[0] * F.d[0] + n[2] * F.d[1];
    const rad = [F.ru[0] * cs + F.d[0] * sn, F.ru[1] * cs + F.d[1] * sn], tan = [-F.ru[0] * sn + F.d[0] * cs, -F.ru[1] * sn + F.d[1] * cs];
    const o = [nw * rad[0] + ns * tan[0], n[1], nw * rad[1] + ns * tan[1]], l = Math.hypot(...o) || 1;
    return o.map((v) => v / l);
  };
  let slices = 0;
  for (const g of m.groups.values()) {
    const vcount = g.pos.length / 3;
    const covered = g.faces ? g.faces.reduce((s, f) => s + f.ic, 0) === g.idx.length : false;
    if (!covered || EXTRA.some((k) => g[k])) { // no face records (overlay shells) or per-vertex extras: move the points only
      for (let i = 0; i < vcount; i++) {
        const p = [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], s = sOf(p[0], p[2]), q = place(p), n = turn([g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2]], s);
        g.pos.splice(i * 3, 3, ...q); g.nrm.splice(i * 3, 3, ...n);
      }
      continue;
    }
    const pos = [], nrm = [], uv = [], idx = [], faces = [];
    const V = (i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]];
    for (const f of g.faces) {
      // the face's triangles, cut by the slice planes s = k x step (canonical edge order: shared edges cut identically)
      const bySlab = new Map();
      for (let t = f.i; t < f.i + f.ic; t += 3) {
        const T = [V(g.idx[t]), V(g.idx[t + 1]), V(g.idx[t + 2])], S = T.map((v) => sOf(v[0], v[2]));
        const k0 = Math.floor(Math.min(...S) / F.step), k1 = Math.floor(Math.max(...S) / F.step - 1e-9);
        for (let k = k0; k <= Math.max(k0, k1); k++) {
          const lo = k * F.step, hi = (k + 1) * F.step;
          let poly = T.map((v, i) => ({ v, s: S[i] }));
          for (const [cut, keep] of [[lo, (s) => s >= lo - 1e-9], [hi, (s) => s <= hi + 1e-9]]) {
            const out = [];
            for (let i = 0; i < poly.length; i++) {
              const A = poly[i], B = poly[(i + 1) % poly.length], ia = keep(A.s), ib = keep(B.s);
              if (ia) out.push(A);
              if (ia !== ib) {
                const [P, Q] = A.s < B.s || (A.s === B.s && A.v[0] <= B.v[0]) ? [A, B] : [B, A];
                const tt = (cut - P.s) / (Q.s - P.s);
                out.push({ v: lerp(P.v, Q.v, tt, 8), s: cut });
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
      for (const [k, polys] of [...bySlab.entries()].sort((x, y) => x[0] - y[0])) {
        const base = pos.length / 3, i0 = idx.length, sMid = (k + 0.5) * F.step;
        let nv = 0;
        for (const poly of polys) {
          const b0 = base + nv;
          for (const { v, s } of poly) { const q = place(v); pos.push(...q); nrm.push(...turn([v[3], v[4], v[5]], s)); uv.push(v[6], v[7]); nv++; }
          for (let i = 1; i + 1 < poly.length; i++) idx.push(b0, b0 + i, b0 + i + 1);
        }
        faces.push({ ...f, v: base, vc: nv, i: i0, ic: idx.length - i0, n: turn(f.n, polys.length && bySlab.size > 1 ? sMid : sOf(...centroidXZ(polys))) });
        slices++;
      }
    }
    g.pos = pos; g.nrm = nrm; g.uv = uv; g.idx = idx; g.faces = faces;
  }
  return { slices };
}
function centroidXZ(polys) { let x = 0, z = 0, n = 0; for (const P of polys) for (const { v } of P) { x += v[0]; z += v[2]; n++; } return [x / n, z / n]; }
