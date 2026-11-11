// An independent brute-force oracle for the critique convergence test (test/critique3d.test.js): it
// shares no code with src/asset/critique. It builds a model with the plain builder, splits it into
// shells (connected triangles of one part; a boolean cutter's faces count as its target's), and
// answers, by comparing every triangle with every other:
//   detached: the solid shells do not form one touching group (exact triangle distance <= contact, or
//             wholly inside a closed shell); the body is the group with the most surface area
//   overlaps: a sample point of one shell (corners, edge points, centroids) lies inside another closed
//             shell (ray parity) deeper than `depth` from its surface
//   zfight:   same-facing triangles of different parts in one plane (every corner of one within
//             `zfight` of the other's plane, within 3 deg) overlapping by more than `area` in total,
//             not covered by a closed shell right in front of them. Back-to-back faces of see-through
//             parts are NOT checked (the oracle does not know materials): a documented gap.
// Tolerances default to the critique's prop class in px (contact 0.16, depth 0.32, zfight 0.032, area
// 0.1024): the oracle is at least as strict as the critique. Results name parts by their name (index
// when unnamed). Only for small models (a few thousand triangles) without kit assemblies or on_hull.
import { buildModel } from '../../src/model3d.js';

const NON_SOLID = new Set(['light', 'marker', 'fog_card', 'god_ray', 'decal', 'neon', 'holo']);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist2 = (a, b) => { const d = sub(a, b); return dot(d, d); };

/** Closest point on triangle (barycentric clamp by testing the face and the three edges). */
function closestTri(p, a, b, c) {
  const n = cross(sub(b, a), sub(c, a)), nn = dot(n, n);
  if (nn > 1e-18) {
    const t = dot(sub(p, a), n) / nn, q = sub(p, n.map((v) => v * t));
    const inside = [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(q, u)), n) >= 0);
    if (inside) return q;
  }
  let best = null, bd = Infinity;
  for (const [u, v] of [[a, b], [b, c], [c, a]]) {
    const e = sub(v, u), L = dot(e, e), t = L > 0 ? Math.max(0, Math.min(1, dot(sub(p, u), e) / L)) : 0, q = lerp(u, v, t), d = dist2(p, q);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}
/** Squared distance between segments (sampled finely and refined: an oracle may be slow, not clever). */
function segSeg2(p, q, r, s) {
  let best = Infinity;
  const N = 24;
  for (let i = 0; i <= N; i++) { const a = lerp(p, q, i / N); const e = sub(s, r), L = dot(e, e), t = L > 0 ? Math.max(0, Math.min(1, dot(sub(a, r), e) / L)) : 0; best = Math.min(best, dist2(a, lerp(r, s, t))); }
  return best;
}
/** Does segment pq cross triangle abc (strictly through its plane)? */
function segHits(p, q, a, b, c) {
  const n = cross(sub(b, a), sub(c, a)), d0 = dot(n, sub(p, a)), d1 = dot(n, sub(q, a));
  const L = Math.sqrt(dot(n, n));
  if (L < 1e-12 || !((d0 > 1e-9 * L && d1 < -1e-9 * L) || (d0 < -1e-9 * L && d1 > 1e-9 * L))) return false;
  const x = lerp(p, q, d0 / (d0 - d1));
  return [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(x, u)), n) > 0);
}
function triDist2(A, B) {
  for (let i = 0; i < 3; i++) if (segHits(A[i], A[(i + 1) % 3], ...B) || segHits(B[i], B[(i + 1) % 3], ...A)) return 0;
  let best = Infinity;
  for (const v of A) best = Math.min(best, dist2(v, closestTri(v, ...B)));
  for (const v of B) best = Math.min(best, dist2(v, closestTri(v, ...A)));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) best = Math.min(best, segSeg2(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]));
  return best;
}
const boxOf = (T) => { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (const t of T) for (const v of t) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[k]); mx[k] = Math.max(mx[k], v[k]); } return { mn, mx }; };
const boxGap2 = (a, b) => { let d = 0; for (let k = 0; k < 3; k++) { const g = Math.max(0, a.mn[k] - b.mx[k], b.mn[k] - a.mx[k]); d += g * g; } return d; };

/** Inside a closed shell: parity of crossings along a skew ray. */
function insideShell(p, T) {
  const far = [p[0] + 1e5 * 0.5373, p[1] + 1e5 * 0.6713, p[2] + 1e5 * 0.5105];
  let n = 0;
  for (const t of T) if (segHits(p, far, ...t)) n++;
  return n % 2 === 1;
}

const build = (def, getModel) => {
  const tex = (s) => ({ width: 16, height: 16, key: String(JSON.stringify(s)), id: String(JSON.stringify(s)) });
  return buildModel(def, { tex, getModel, noUnwrap: true });
};

/**
 * Shells of a built model: [{part, name, type, tris:[[p,p,p]], closed, box}] (model space: the origin
 * shift undone). raw: a boolean part's faces stay its own (else they count as its target's).
 */
export function shellsOf(def, getModel, { raw = false } = {}) {
  const built = build(def, getModel);
  const sh = built.shift || [0, 0, 0];
  const owner = new Map();
  if (!raw) for (const r of built.parts || []) if (r.boolean) owner.set(r.i, r.boolean.target);
  const parts = (built.def ?? def).parts;
  // positions welded to 1e-4
  const key = (v) => v.map((x) => Math.round(x * 1e4)).join(',');
  const byPart = new Map();
  for (const g of built.mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) for (let i = f.i; i < f.i + f.ic; i += 3) {
      const tri = [0, 1, 2].map((c) => { const x = g.idx[i + c] * 3; return [g.pos[x] - sh[0], g.pos[x + 1] - sh[1], g.pos[x + 2] - sh[2]]; });
      const pi = owner.get(f.pi) ?? f.pi;
      if (!byPart.has(pi)) byPart.set(pi, []);
      byPart.get(pi).push(tri);
    }
  }
  const shells = [];
  for (const [pi, T] of byPart) {
    // connected components by shared (welded) corners
    const par = T.map((_, i) => i), find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
    const seen = new Map();
    T.forEach((t, i) => { for (const v of t) { const k = key(v); if (seen.has(k)) par[find(i)] = find(seen.get(k)); else seen.set(k, i); } });
    const comp = new Map();
    T.forEach((t, i) => { const r = find(i); if (!comp.has(r)) comp.set(r, []); comp.get(r).push(t); });
    for (const tris of comp.values()) {
      // closed: every edge used an even number of times
      const E = new Map();
      for (const t of tris) for (let k = 0; k < 3; k++) { const a = key(t[k]), b = key(t[(k + 1) % 3]), e = a < b ? `${a}|${b}` : `${b}|${a}`; E.set(e, (E.get(e) || 0) + 1); }
      shells.push({ part: pi, name: String(parts[pi]?.name ?? pi), type: parts[pi]?.type, tris, closed: [...E.values()].every((n) => n % 2 === 0), box: boxOf(tris) });
    }
  }
  return shells;
}

/** Bounding box of every part (by name) in model space: {name: {mn, mx}} (raw: a unioned part keeps its own faces). */
export function partBoxes(def, getModel, { raw = false } = {}) {
  const out = {};
  for (const s of shellsOf(def, getModel, { raw })) {
    const b = out[s.name];
    out[s.name] = b ? { mn: b.mn.map((v, k) => Math.min(v, s.box.mn[k])), mx: b.mx.map((v, k) => Math.max(v, s.box.mx[k])) } : { mn: [...s.box.mn], mx: [...s.box.mx] };
  }
  return out;
}

/** Do parts a and b (names; raw faces) touch: triangles within contact, or crossing? */
export function touching(def, getModel, a, b, contact = 0.16) {
  const S = shellsOf(def, getModel, { raw: true }), A = S.filter((s) => s.name === a), B = S.filter((s) => s.name === b);
  for (const x of A) for (const y of B) {
    if (boxGap2(x.box, y.box) > contact * contact) continue;
    for (const p of x.tris) { const bp = boxOf([p]); for (const q of y.tris) if (boxGap2(bp, boxOf([q])) <= contact * contact && triDist2(p, q) <= contact * contact) return true; }
  }
  return false;
}

/** Overlap area of two (near) coplanar triangles projected on the plane with normal n. */
function clipArea(A, B, n) {
  const ax = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = cross(n, ax), l1 = Math.hypot(...e1), u = e1.map((v) => v / l1), w = cross(n, u);
  const pr = (p) => [dot(p, u), dot(p, w)];
  let poly = A.map(pr);
  const C = B.map(pr);
  const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
  if (area2(C) < 0) C.reverse();
  for (let i = 0; i < 3 && poly.length; i++) {
    const p = C[i], q = C[(i + 1) % 3], side = (v) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);
    const out = [];
    for (let j = 0; j < poly.length; j++) {
      const c = poly[j], d = poly[(j + 1) % poly.length], sc = side(c), sd = side(d);
      if (sc >= 0) out.push(c);
      if ((sc >= 0) !== (sd >= 0)) { const k = sc / (sc - sd); out.push([c[0] + (d[0] - c[0]) * k, c[1] + (d[1] - c[1]) * k]); }
    }
    poly = out;
  }
  return poly.length < 3 ? 0 : Math.abs(area2(poly));
}

/**
 * -> {detached: [names of the shells off the main group], overlaps: [[name, name]], zfight: [[name, name]],
 * shells}. Tolerances: {contact, depth, zfight, area} (model units; see the header).
 */
export function oracle(def, getModel, { contact = 0.16, depth = 0.32, zfight = 0.032, area = 0.1024 } = {}) {
  const shells = shellsOf(def, getModel).filter((s) => !NON_SOLID.has(s.type));
  const n = shells.length, par = shells.map((_, i) => i), find = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  const near = (A, B) => {
    if (boxGap2(A.box, B.box) > contact * contact) return false;
    for (const a of A.tris) { const ba = boxOf([a]); for (const b of B.tris) if (boxGap2(ba, boxOf([b])) <= contact * contact && triDist2(a, b) <= contact * contact) return true; }
    return false;
  };
  const sample = (S) => { const out = []; for (const t of S.tris) { for (let k = 0; k < 3; k++) for (const u of [0, 0.25, 0.5, 0.75]) out.push(lerp(t[k], t[(k + 1) % 3], u)); out.push(lerp(lerp(t[0], t[1], 0.5), t[2], 1 / 3)); } return out; };
  const deepIn = (P, S) => {
    if (!S.closed || boxGap2(P.box, S.box) > 0) return false;
    for (const p of sample(P)) {
      if ([0, 1, 2].some((k) => p[k] <= S.box.mn[k] + depth || p[k] >= S.box.mx[k] - depth)) continue;
      if (!insideShell(p, S.tris)) continue;
      let d = Infinity;
      for (const t of S.tris) d = Math.min(d, dist2(p, closestTri(p, ...t)));
      if (d > depth * depth) return true;
    }
    return false;
  };
  const inside = (P, S) => S.closed && [0, 1, 2].every((k) => P.box.mn[k] >= S.box.mn[k] && P.box.mx[k] <= S.box.mx[k]) && insideShell(P.tris[0][0], S.tris);
  const overlaps = [], zf = new Map();
  const pairName = (a, b) => [a.name, b.name].sort();
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (near(shells[i], shells[j])) par[find(i)] = find(j);
    // wholly inside a closed shell (at any depth) is held by it
    else if (inside(shells[i], shells[j]) || inside(shells[j], shells[i])) par[find(i)] = find(j);
    const inOther = deepIn(shells[i], shells[j]) || deepIn(shells[j], shells[i]);
    // a shell sunk in another is held by it (attached), and overlaps it when they are different parts
    if (inOther) { par[find(i)] = find(j); if (shells[i].part !== shells[j].part) overlaps.push(pairName(shells[i], shells[j])); }
    // z-fighting: same-facing coplanar triangles of two parts
    if (shells[i].part === shells[j].part || boxGap2(shells[i].box, shells[j].box) > zfight * zfight) continue;
    for (const a of shells[i].tris) {
      const na = cross(sub(a[1], a[0]), sub(a[2], a[0])), la = Math.hypot(...na);
      if (la < 1e-12) continue;
      const u = na.map((v) => v / la), ba = boxOf([a]);
      for (const b of shells[j].tris) {
        if (boxGap2(ba, boxOf([b])) > zfight * zfight) continue;
        const nb = cross(sub(b[1], b[0]), sub(b[2], b[0])), lb = Math.hypot(...nb);
        if (lb < 1e-12 || dot(u, nb) / lb < Math.cos((3 * Math.PI) / 180)) continue;
        if (b.some((p) => Math.abs(dot(u, sub(p, a[0]))) > zfight)) continue;
        const ar = clipArea(a, b, u);
        if (ar <= 1e-9) continue;
        // covered: a closed shell of a third part right in front of the shared face
        const c = [0, 1, 2].map((k) => (a[0][k] + a[1][k] + a[2][k]) / 3), front = c.map((v, k) => v + u[k] * Math.max(2 * contact, 4 * zfight));
        if (shells.some((S) => S !== shells[i] && S !== shells[j] && S.closed && [0, 1, 2].every((k) => front[k] >= S.box.mn[k] && front[k] <= S.box.mx[k]) && insideShell(front, S.tris))) continue;
        const k = pairName(shells[i], shells[j]).join('|');
        zf.set(k, (zf.get(k) || 0) + ar);
      }
    }
  }
  // the body is the group with the most surface area (as a viewer sees it)
  const surfaceArea = (S) => S.tris.reduce((s, t) => s + Math.hypot(...cross(sub(t[1], t[0]), sub(t[2], t[0]))) / 2, 0);
  const size = new Map();
  for (let i = 0; i < n; i++) size.set(find(i), (size.get(find(i)) || 0) + surfaceArea(shells[i]));
  const main = [...size].sort((a, b) => b[1] - a[1])[0]?.[0];
  return {
    detached: shells.filter((_, i) => find(i) !== main).map((s) => s.name),
    overlaps,
    zfight: [...zf].filter(([, a]) => a > area).map(([k]) => k.split('|')),
    shells: n,
  };
}
