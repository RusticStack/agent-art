// T2 (H3, D8): a lumpiness measure for sculpted skins that does not rise just because the mesh has few triangles, and
// a relax pass that evens out the lumps of a blended skin.
//
// Lumpiness: the area-weighted mean angle (deg) between each triangle's plane and the field gradient at the triangle's
// centre. A faithful mesh of a smooth form has its corners on the surface, so its planes follow the gradient to second
// order in the triangle size (a coarse but clean sphere reads under about 2 deg); a lump (corners off the surface
// relative to their neighbours) tilts the plane to first order. Triangles more than 40 deg off (real creases and
// blend seams the field does not see) are left out, as in the older "normal noise".
// Relax: each corner moves toward the mean of its neighbours along the surface (the tangential part only), then back
// onto the surface (the field's zero) by Newton steps along the gradient. Corners on feature lines (neighbouring
// triangles bending past feature_angle) stay where they are, so creases and silhouettes keep their place.
const D2R = Math.PI / 180;
const at = (P, i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
function triN(A, B, C) {
  const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 1e-12 ? { n: [n[0] / l, n[1] / l, n[2] / l], a: l / 2 } : null;
}

/** Lumpiness in degrees: P packed [x,y,z,..], tris [[i,j,k],..], grad(p) -> unit gradient | null. */
export function skinLumpiness(P, tris, grad, skipDeg = 40, maxTris = 6000) {
  let s = 0, w = 0;
  const cs = Math.cos(skipDeg * D2R), stride = Math.max(1, Math.ceil(tris.length / maxTris));
  for (let ti = 0; ti < tris.length; ti += stride) {
    const t = tris[ti];
    const A = at(P, t[0]), B = at(P, t[1]), C = at(P, t[2]), r = triN(A, B, C);
    if (!r) continue;
    // the plane of a clean chord triangle equals the surface normal somewhere inside it: take the best match over a
    // grid of points in the triangle, so a coarse triangle (a wider spread of normals under it) is not counted as lumpy
    let best = -1, any = false, far = true;
    for (let i = 0; i <= 3; i++) for (let j = 0; i + j <= 3; j++) {
      const a = i / 3, b = j / 3, c0 = 1 - a - b;
      const g = grad([0, 1, 2].map((q) => A[q] * a + B[q] * b + C[q] * c0));
      if (!g) continue;
      any = true;
      const c = Math.abs(r.n[0] * g[0] + r.n[1] * g[1] + r.n[2] * g[2]);
      if (c >= cs) far = false;
      if (c > best) best = c;
    }
    if (!any || far) continue;
    s += (Math.acos(Math.min(1, best)) / D2R) * r.a; w += r.a;
  }
  return w > 0 ? +(s / w).toFixed(3) : 0;
}

/**
 * Relax a skin onto its field. -> a new packed position array (P is not changed).
 * field(p) -> signed value (0 on the surface), iterations, featureDeg (corners on sharper bends stay), h = the voxel.
 */
export function relaxSkin(P0, tris, field, { iterations = 3, featureDeg = 30, h = 1, strength = 0.5 } = {}) {
  const n = P0.length / 3, P = Float64Array.from(P0);
  const nb = Array.from({ length: n }, () => new Set());
  for (const t of tris) for (let q = 0; q < 3; q++) { nb[t[q]].add(t[(q + 1) % 3]); nb[t[q]].add(t[(q + 2) % 3]); }
  // fixed corners: on a feature line (faces around it bend more than featureDeg from their mean) or on an open edge
  const fixed = new Uint8Array(n);
  const fn = Array.from({ length: n }, () => []);
  for (const t of tris) { const r = triN(at(P, t[0]), at(P, t[1]), at(P, t[2])); if (r) for (const i of t) fn[i].push(r.n); }
  const fc = Math.cos(featureDeg * D2R);
  for (let i = 0; i < n; i++) {
    const L = fn[i];
    if (L.length < 3) { fixed[i] = 1; continue; }
    const m = [0, 0, 0];
    for (const v of L) { m[0] += v[0]; m[1] += v[1]; m[2] += v[2]; }
    const l = Math.hypot(...m) || 1;
    if (L.some((v) => (v[0] * m[0] + v[1] * m[1] + v[2] * m[2]) / l < fc)) fixed[i] = 1;
  }
  const e = h * 0.15;
  const rawGrad = (p) => [
    (field([p[0] + e, p[1], p[2]]) - field([p[0] - e, p[1], p[2]])) / (2 * e),
    (field([p[0], p[1] + e, p[2]]) - field([p[0], p[1] - e, p[2]])) / (2 * e),
    (field([p[0], p[1], p[2] + e]) - field([p[0], p[1], p[2] - e])) / (2 * e)];
  const maxMove = h * 0.5;
  for (let it = 0; it < iterations; it++) {
    const next = Float64Array.from(P);
    for (let i = 0; i < n; i++) {
      if (fixed[i] || !nb[i].size) continue;
      const p = at(P, i), c = [0, 0, 0];
      for (const j of nb[i]) { c[0] += P[j * 3]; c[1] += P[j * 3 + 1]; c[2] += P[j * 3 + 2]; }
      const k = nb[i].size, L = [c[0] / k - p[0], c[1] / k - p[1], c[2] / k - p[2]];
      const g = rawGrad(p), gl = Math.hypot(...g);
      if (!(gl > 1e-9)) continue;
      const u = g.map((x) => x / gl), d = L[0] * u[0] + L[1] * u[1] + L[2] * u[2];
      let q = [0, 1, 2].map((a) => p[a] + strength * (L[a] - d * u[a]));
      // back onto the surface: two Newton steps along the gradient
      for (let s = 0; s < 2; s++) {
        const f = field(q), gq = rawGrad(q), g2 = gq[0] * gq[0] + gq[1] * gq[1] + gq[2] * gq[2];
        if (!(g2 > 1e-12)) break;
        q = [0, 1, 2].map((a) => q[a] - (f * gq[a]) / g2);
      }
      const mv = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      if (!Number.isFinite(mv)) continue;
      if (mv > maxMove) q = [0, 1, 2].map((a) => p[a] + ((q[a] - p[a]) * maxMove) / mv);
      next[i * 3] = q[0]; next[i * 3 + 1] = q[1]; next[i * 3 + 2] = q[2];
    }
    P.set(next);
  }
  return P;
}
