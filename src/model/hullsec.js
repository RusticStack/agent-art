// Hull sections (V3b): cross-sections at stations along a blueprint hull, fitted into the top and side outlines.
//
// blueprint.sections = {"<hull id>": [{z, pts:[[x,y],..] | shape:"ellipse"|"superellipse"|"rect"|"ngon", w?, h?, n?,
//   exp?, crease?:[point indices]}, ..]}
// Each section is normalised to its own box and scaled into the station box at its z (x from the top view, y from the
// side view), so the outlines stay the authority for the silhouette and the sections decide the shape in between.
// Between stations the sampled curves are blended linearly; crease points are hard feature lines, the rest is smooth.
import { loopPoints, findPath, spanAt, bboxOf } from './bpread.js';

const area2 = (P) => { let a = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) a += P[j][0] * P[i][1] - P[i][0] * P[j][1]; return a / 2; };

/** Control points + crease flags of one section spec (any box; normalised later). */
export function sectionControl(s, what = 'section') {
  if (!s || typeof s !== 'object') throw new Error(`${what} must be {z, pts:[[x,y],..] | shape:"ellipse"|"superellipse"|"rect"|"ngon", crease?:[indices]}`);
  if (Array.isArray(s.pts)) {
    const P = loopPoints(s.pts, `${what}.pts`);
    const C = new Array(P.length).fill(false);
    for (const i of Array.isArray(s.crease) ? s.crease : []) { if (!Number.isInteger(i) || i < 0 || i >= P.length) throw new Error(`${what}.crease: ${i} is not a point index (0..${P.length - 1})`); C[i] = true; }
    return { P, C, smooth: true };
  }
  const shape = s.shape ?? 'ellipse', w = Number(s.w ?? 1), h = Number(s.h ?? 1);
  if (!(w > 0 && h > 0)) throw new Error(`${what}: w and h must be > 0`);
  if (shape === 'rect') return { P: [[-w, -h], [w, -h], [w, h], [-w, h]], C: [true, true, true, true], smooth: false };
  if (shape === 'ngon') {
    const n = Math.max(3, Math.round(Number(s.n ?? 6)));
    const P = Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (Math.PI / n) + (2 * Math.PI * i) / n; return [w * Math.cos(a), h * Math.sin(a)]; });
    return { P, C: new Array(n).fill(true), smooth: false };
  }
  if (shape === 'ellipse' || shape === 'superellipse') {
    const e = shape === 'ellipse' ? 2 : Math.max(0.5, Number(s.exp ?? 4)), n = 64;
    const P = Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n, c = Math.cos(a), sn = Math.sin(a); return [w * Math.sign(c) * Math.pow(Math.abs(c), 2 / e), h * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e)]; });
    const C = new Array(n).fill(false);
    for (const i of Array.isArray(s.crease) ? s.crease : []) if (Number.isInteger(i) && i >= 0 && i < n) C[i] = true;
    return { P, C, smooth: false };
  }
  throw new Error(`${what}.shape must be ellipse, superellipse, rect or ngon (or give pts)`);
}

/** Catmull-Rom through the control points (corners at creases) -> a dense loop with crease flags. */
function densify({ P, C, smooth }, per = 8) {
  if (!smooth) return { P, C };
  const n = P.length, out = [], oc = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    // a crease end keeps its segment straight-tangent (the curve meets it at an angle)
    const m1 = C[i] ? [p2[0] - p1[0], p2[1] - p1[1]] : [(p2[0] - p0[0]) / 2, (p2[1] - p0[1]) / 2];
    const m2 = C[(i + 1) % n] ? [p2[0] - p1[0], p2[1] - p1[1]] : [(p3[0] - p1[0]) / 2, (p3[1] - p1[1]) / 2];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t, h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
      out.push([h00 * p1[0] + h10 * m1[0] + h01 * p2[0] + h11 * m2[0], h00 * p1[1] + h10 * m1[1] + h01 * p2[1] + h11 * m2[1]]);
      oc.push(k === 0 && C[i]);
    }
  }
  return { P: out, C: oc };
}

/**
 * The section as M points in the unit box (-1..1), counter-clockwise, starting at the top centre, with crease flags.
 * Samples are spread by arc length between creases, so creases land on sample points (feature lines stay lines).
 */
export function sampleSection(spec, M = 48, what = 'section', share = null) {
  let { P, C } = densify(sectionControl(spec, what));
  const b = bboxOf(P), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, hx = (b[2] - b[0]) / 2 || 1, hy = (b[3] - b[1]) / 2 || 1;
  P = P.map(([x, y]) => [(x - cx) / hx, (y - cy) / hy]);
  if (area2(P) < 0) { P = P.slice().reverse(); C = C.slice().reverse(); }
  // start: the point nearest the top centre
  let s0 = 0, bd = Infinity;
  P.forEach(([x, y], i) => { const d = Math.abs(x) * 2 + (1 - y); if (d < bd) { bd = d; s0 = i; } });
  P = [...P.slice(s0), ...P.slice(0, s0)]; C = [...C.slice(s0), ...C.slice(0, s0)];
  const n = P.length, seg = [], cum = [0];
  for (let i = 0; i < n; i++) { const a = P[i], q = P[(i + 1) % n]; seg.push(Math.hypot(q[0] - a[0], q[1] - a[1])); cum.push(cum[i] + seg[i]); }
  const L = cum[n] || 1;
  const anchors = [0, ...C.map((c, i) => (c && i > 0 ? i : -1)).filter((i) => i > 0), n];
  // samples per span between anchors, by length (at least 1 each)
  const spans = anchors.slice(0, -1).map((a, q) => ({ a, b: anchors[q + 1], len: cum[anchors[q + 1]] - cum[a] }));
  const frac = share && share.length === spans.length ? share : spans.map((s) => s.len / L);
  let counts = frac.map((f) => Math.max(1, Math.round(f * M)));
  let tot = counts.reduce((x, y) => x + y, 0);
  while (tot > M) { const i = counts.indexOf(Math.max(...counts)); if (counts[i] <= 1) break; counts[i]--; tot--; }
  while (tot < M) { let i = 0, best = -1; frac.forEach((f, q) => { const r = f / counts[q]; if (r > best) { best = r; i = q; } }); counts[i]++; tot++; }
  const at = (d) => { let i = 0; while (i < n - 1 && cum[i + 1] < d) i++; const t = seg[i] ? (d - cum[i]) / seg[i] : 0, a = P[i], q = P[(i + 1) % n]; return [a[0] + (q[0] - a[0]) * t, a[1] + (q[1] - a[1]) * t]; };
  const out = [], crease = [];
  spans.forEach((s, q) => { for (let k = 0; k < counts[q]; k++) { out.push(at(cum[s.a] + ((cum[s.b] - cum[s.a]) * k) / counts[q])); crease.push(k === 0 && C[s.a % n]); } });
  return { pts: out, crease, creases: crease.filter(Boolean).length, fractions: spans.map((s) => s.len / L) };
}

/**
 * The frame of one hull: z range, station box at z (from the outlines), section curve at z (blended between the
 * stations of blueprint.sections[id], or one default section). -> {z0, z1, zs, box(z), curve(z), crease, notes}
 */
export function hullFrame(bp, id, o = {}) {
  const top = findPath(bp, 'top', id), side = findPath(bp, 'side', id), front = findPath(bp, 'front', id);
  if (!top || !side) throw new Error(`blueprint path "${id}" must be in the top and the side view (found in: ${['top', 'side', 'front'].filter((v) => findPath(bp, v, id)).join(', ') || 'none'})`);
  const T = loopPoints(top.pts, `top ${id}`), S = loopPoints(side.pts, `side ${id}`);
  const bt = bboxOf(T), bs = bboxOf(S);
  const z0 = Math.max(bt[0], bs[0]), z1 = Math.min(bt[2], bs[2]);
  if (!(z1 > z0)) throw new Error(`blueprint path "${id}": its top view (z ${bt[0]}..${bt[2]} m) and side view (z ${bs[0]}..${bs[2]} m) do not overlap along z`);
  const M = Math.max(8, Math.min(256, Math.round(Number(o.around ?? 48))));
  const notes = [];
  let st = bp.sections && bp.sections[id];
  if (st !== undefined && !Array.isArray(st)) throw new Error(`blueprint sections.${id} must be a list of stations [{z, pts | shape, crease?}, ..]`);
  if (!st || !st.length) {
    const r = Math.max(0, Math.min(1, Number(o.round ?? 1)));
    st = [front && o.section !== 'round' ? { z: z0, pts: front.pts, crease: front.crease ?? [] } : { z: z0, shape: r >= 1 ? 'ellipse' : 'superellipse', exp: 2 + (1 - r) * 8 }];
    notes.push(front && o.section !== 'round' ? 'section: the front outline at every station (blueprint.sections changes it along the hull)' : `section: ${r >= 1 ? 'ellipse' : `superellipse (round ${r})`} at every station (blueprint.sections changes it)`);
  }
  let stations = st.map((s, i) => ({ z: Number(s.z), ...sampleSection(s, M, `sections.${id}[${i}]`) }));
  // the same crease count everywhere: one shared split of the samples, so the crease lines run the whole length
  const nc = stations[0].fractions.length;
  if (stations.length > 1 && nc > 1 && stations.every((s) => s.fractions.length === nc)) {
    const avg = Array.from({ length: nc }, (_, q) => stations.reduce((x, s) => x + s.fractions[q], 0) / stations.length);
    stations = st.map((s, i) => ({ z: Number(s.z), ...sampleSection(s, M, `sections.${id}[${i}]`, avg) }));
  }
  stations.sort((a, b) => a.z - b.z);
  if (stations.some((s) => !Number.isFinite(s.z))) throw new Error(`blueprint sections.${id}: every station needs z (metres along the hull)`);
  // a crease line runs between two stations only when both have the same crease pattern
  const box = (z) => { const zz = Math.min(z1 - 1e-6, Math.max(z0 + 1e-6, z)); const xs = spanAt(T, zz) || [0, 0], ys = spanAt(S, zz) || [0, 0]; return { xl: xs[0], xr: xs[1], yb: ys[0], yt: ys[1] }; };
  const curve = (z) => {
    if (z <= stations[0].z || stations.length === 1) return stations[0];
    const last = stations[stations.length - 1];
    if (z >= last.z) return last;
    let i = 0;
    while (z > stations[i + 1].z) i++;
    const a = stations[i], b = stations[i + 1], t = (z - a.z) / (b.z - a.z), s = t * t * (3 - 2 * t);
    const same = a.crease.every((c, q) => c === b.crease[q]);
    return { pts: a.pts.map((p, q) => [p[0] + (b.pts[q][0] - p[0]) * s, p[1] + (b.pts[q][1] - p[1]) * s]), crease: a.crease.map((c, q) => (same ? c : c && b.crease[q])) };
  };
  // stations along z: uniform samples, every outline vertex, every section station
  const N = Math.max(8, Math.round(Number(o.samples ?? 48)));
  const zs = new Set();
  for (let q = 0; q <= N; q++) zs.add(+(z0 + ((z1 - z0) * q) / N).toFixed(5));
  for (const [u] of [...T, ...S]) if (u > z0 && u < z1) zs.add(+u.toFixed(5));
  for (const s of stations) if (s.z > z0 && s.z < z1) zs.add(+s.z.toFixed(5));
  const list = [...zs].sort((a, b) => a - b).filter((z, q, arr) => q === 0 || z - arr[q - 1] > (z1 - z0) / (N * 8));
  return { z0, z1, zs: list, box, curve, M, notes, front };
}
