// T3 (T1 gap): floor and ceiling slabs of joined rooms. Each room's slab is its outline pushed out by the wall
// thickness (it carries the walls). Where two rooms touch and are joined (no wall), both slabs used to run a wall
// thickness into each other: overlapping tops at the same height. Now, on an edge whose whole length is joined, the
// earlier room keeps its push-out and the later room pulls its edge back by the same amount: the two slabs meet edge to
// edge. A partly joined edge keeps the push-out (the wall beyond the opening needs the slab under it).

/** An outline with each edge moved out (+) or in (-) by its own distance ds[i] (edge i = P[i] -> P[i+1]); P CCW or CW. */
export function offsetEdges(P, ds) {
  const n = P.length, ccw = P.reduce((s, p, i) => s + p[0] * P[(i + 1) % n][1] - P[(i + 1) % n][0] * p[1], 0) > 0;
  const lines = P.map((a, i) => {
    const b = P[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const out = ccw ? [d[1], -d[0]] : [-d[1], d[0]]; // outward normal
    return { p: [a[0] + out[0] * ds[i], a[1] + out[1] * ds[i]], d };
  });
  return P.map((_, i) => {
    const A = lines[(i + n - 1) % n], B = lines[i], det = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(det) < 1e-9) return B.p.slice(); // collinear neighbours: the moved point itself
    const t = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / det;
    return [A.p[0] + A.d[0] * t, A.p[1] + A.d[1] * t];
  });
}

/** Per-edge push-out of a room's slab: t, or -t on edges wholly joined to an earlier room. */
export function slabOffsets(Rm, t) {
  return Rm.pts.map((_, e) => {
    const g = Rm.segOf?.(e), kg = g ? Rm.chain.segs.indexOf(g) : -1, J = Rm.joinedLater?.get(kg) ?? [];
    const len = g ? g.s1 - g.s0 : 0, covered = J.reduce((s, [a, b]) => s + (b - a), 0);
    return g && covered >= len - 0.01 ? -t : t;
  });
}
