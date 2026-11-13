// X5 item 5: a camera from image cues, no known 3D points. fit:{from:{ground, vertical?, symmetry?, length?, centre?}}:
// - ground: 4 corners [[u,v] x4] of a rectangle on the floor (in order) or lines:[[a,b],[a,b],[a,b],[a,b]] (lines 0 and 1
//   parallel, 2 and 3 parallel and square to them): two vanishing points -> the focal length and the floor's tilt;
// - vertical: [[a,b], ..] image segments of upright edges -> the up direction (better than the floor's normal alone);
// - symmetry: [[left, right] | {l, r, id}, ..] mirror pairs (the same feature on both sides) -> the symmetry plane's normal
//   (world x) and, once the camera is placed, each pair lifted to 3D as a named point (x > 0; the form mirrors it);
// - length: {a:[u,v], b:[u,v], metres, on?:"ground"|"pair"} -> the scale (camera height);
// - centre: [u,v] = where the symmetry plane meets the floor (default: the middle of the ground rectangle) -> the origin.
// Principal point at the image centre. Residuals per cue, plausibility notes (fov, camera distance, camera under the floor).
import { solveCues } from './cuefit.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0]; };
const r3 = (x) => Math.round(x * 1000) / 1000;
const D2R = Math.PI / 180;
const isUV = (p) => Array.isArray(p) && p.length === 2 && p.every((x) => Number.isFinite(Number(x)));
const isSeg = (s) => Array.isArray(s) && s.length === 2 && s.every(isUV);

/** Smallest-eigenvalue vector of a symmetric 3 x 3 matrix (Jacobi). */
function smallest3(A0) {
  const A = A0.slice(), V = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += A[p * 3 + q] ** 2;
    if (off < 1e-24) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      const apq = A[p * 3 + q]; if (Math.abs(apq) < 1e-300) continue;
      const th = (A[q * 3 + q] - A[p * 3 + p]) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const a = A[k * 3 + p], b = A[k * 3 + q]; A[k * 3 + p] = c * a - s * b; A[k * 3 + q] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = A[p * 3 + k], b = A[q * 3 + k]; A[p * 3 + k] = c * a - s * b; A[q * 3 + k] = s * a + c * b; }
      for (let k = 0; k < 3; k++) { const a = V[k * 3 + p], b = V[k * 3 + q]; V[k * 3 + p] = c * a - s * b; V[k * 3 + q] = s * a + c * b; }
    }
  }
  let i = 0; for (let k = 1; k < 3; k++) if (A[k * 4] < A[i * 4]) i = k;
  return [V[i], V[3 + i], V[6 + i]];
}

/**
 * Plausibility of a solved camera: fov outside 10-90 deg, the camera far outside the scene (distance > 12 x the scene's
 * size), the camera under the floor. -> notes (empty when plausible).
 */
export function plausibility({ fov, dist, extent, height = null }) {
  const out = [];
  if (fov < 10) out.push(`fov ${r3(fov)} deg is under 10 (a near-orthographic camera far away: usually a bad fit; fix fov to 30-45 for a photo-like render)`);
  if (fov > 90) out.push(`fov ${r3(fov)} deg is over 90 (a very wide lens: check the marks)`);
  if (extent > 0 && dist > 12 * extent) out.push(`the camera is ${r3(dist)} m away, ${r3(dist / extent)} x the scene's size (${r3(extent)} m): far outside the scene`);
  if (height !== null && height <= 0) out.push(`the camera is under the floor (height ${r3(height)} m): the floor marks or the vertical lines disagree`);
  return out;
}
/** Lower a confidence word by the plausibility notes. */
export const lowered = (conf, notes) => (notes.length ? (String(conf).startsWith('high') ? 'medium' : 'low') : conf);

/**
 * Solve a camera from image cues on a W x H image. opts.fov fixes the vertical fov when the cues cannot give it.
 * X8: one least-squares solve over every cue (src/model/cuefit.js): the symmetry plane held vertical with the
 * model's yaw against the floor lines solved, a shifted lens centre (principal:"solve"), the focal length from circles,
 * right angles, rectangles and lengths, check cues and an honest count of constraints. fitCuesLinear is the X5
 * vanishing-point solve (kept; the new solve starts from the same vanishing points).
 * -> {camera, rms_px, residuals_px:{ground?, vertical?, symmetry?, ..}, confidence, points:{id:[x,y,z]}, dof, ..}
 */
export function fitCues(from, W, H, opts = {}) { return solveCues(from, W, H, opts, plausibility, lowered); }
export function fitCuesLinear(from, W, H, opts = {}) {
  if (!from || typeof from !== 'object') throw new Error('fit.from must be {ground:[[u,v] x4 corners] | {lines:[[a,b] x4]}, vertical?:[[a,b], ..], symmetry?:[[[uL,vL],[uR,vR]], ..], length?:{a, b, metres}, centre?:[u,v]}');
  const cx = W / 2, cy = H / 2, s = Math.hypot(W, H), notes = [], assumed = [];
  const hom = (p) => [(Number(p[0]) - cx) / s, (Number(p[1]) - cy) / s, 1];
  const lineOf = ([a, b]) => { const l = cross(hom(a), hom(b)); const n = Math.hypot(l[0], l[1]); return n > 0 ? mul(l, 1 / n) : l; };
  const vpOf = (segs) => {
    if (segs.length === 2) return unit(cross(lineOf(segs[0]), lineOf(segs[1])));
    const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const g of segs) { const l = lineOf(g); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i * 3 + j] += l[i] * l[j]; }
    return unit(smallest3(M));
  };
  // ground: corners -> two families of parallel lines; the rectangle's middle (diagonals) for the origin
  let fams = null, mid = null;
  const g = from.ground;
  if (Array.isArray(g) && g.length === 4 && g.every(isUV)) {
    fams = [[[g[0], g[1]], [g[3], g[2]]], [[g[1], g[2]], [g[0], g[3]]]];
    const x = cross(cross(hom(g[0]), hom(g[2])), cross(hom(g[1]), hom(g[3])));
    if (Math.abs(x[2]) > 1e-12) mid = [cx + (x[0] / x[2]) * s, cy + (x[1] / x[2]) * s];
  } else if (g && Array.isArray(g.lines) && g.lines.length === 4 && g.lines.every(isSeg)) fams = [[g.lines[0], g.lines[1]], [g.lines[2], g.lines[3]]];
  else if (g !== undefined) throw new Error('fit.from.ground must be the 4 corners [[u,v], [u,v], [u,v], [u,v]] of a floor rectangle in order, or {lines:[[a,b], [a,b], [a,b], [a,b]]} (lines 0 and 1 parallel on the floor, 2 and 3 parallel and square to them)');
  const vert = from.vertical === undefined ? [] : from.vertical;
  if (!Array.isArray(vert) || !vert.every(isSeg)) throw new Error('fit.from.vertical must be [[[u,v],[u,v]], ..]: image segments of edges that are upright in the world (2+)');
  const sym = (from.symmetry ?? []).map((p, i) => {
    const o = Array.isArray(p) ? { l: p[0], r: p[1] } : p;
    if (!o || !isUV(o.l) || !isUV(o.r)) throw new Error(`fit.from.symmetry[${i}] must be [[uL,vL],[uR,vR]] or {l, r, id?}: the same feature on the left and the right side`);
    return { l: o.l.map(Number), r: o.r.map(Number), id: typeof o.id === 'string' ? o.id : `sym${i}` };
  });
  const vA = fams ? vpOf(fams[0]) : null, vB = fams ? vpOf(fams[1]) : null, vV = vert.length >= 2 ? vpOf(vert) : null, vX = sym.length >= 2 ? vpOf(sym.map((p) => [p.l, p.r])) : null;
  if (!fams && !vV) throw new Error('fit.from needs ground (a floor rectangle\'s 4 corners or 2 pairs of floor lines) or vertical (2+ upright edges) to find the floor');
  // focal length from pairs of square directions (finite vanishing points): f^2 = -(a1 a2 + b1 b2) s^2 / (c1 c2)
  const fs = [];
  const fPair = (p, q) => { if (!p || !q || Math.abs(p[2]) < 1e-9 || Math.abs(q[2]) < 1e-9) return; const f2 = (-(p[0] * q[0] + p[1] * q[1]) * s * s) / (p[2] * q[2]); if (f2 > 0) fs.push(Math.sqrt(f2)); };
  fPair(vA, vB); fPair(vA, vV); fPair(vB, vV); if (!fams) fPair(vX, vV);
  let f;
  if (opts.fov !== undefined) f = H / 2 / Math.tan((Number(opts.fov) / 2) * D2R);
  else if (fs.length) f = fs.reduce((a, b) => a + b, 0) / fs.length;
  else throw new Error('fit.from: the cues do not give the focal length (the floor lines look parallel in the image: a long lens). Add vertical lines, or give fit.fov (vertical degrees)');
  const dirOf = (v) => unit([v[0] * s, -v[1] * s, -v[2] * f]);
  // up: vertical lines, else the floor's normal; upright camera (up has a positive y in camera space)
  let up = vV ? dirOf(vV) : unit(cross(dirOf(vA), dirOf(vB)));
  if (up[1] < 0) up = mul(up, -1);
  // world x: the symmetry direction, else floor direction A; square to up; pointing to the image's right
  let xw = vX ? dirOf(vX) : vA ? dirOf(vA) : null;
  if (!xw) throw new Error('fit.from: with vertical lines only, add symmetry pairs (2+) or the ground to set the other directions');
  xw = unit(sub(xw, mul(up, dot(xw, up))));
  if (xw[0] < 0) xw = mul(xw, -1);
  const zw = cross(xw, up);
  const toW = (v) => [dot(v, xw), dot(v, up), dot(v, zw)];   // camera space -> world
  const rayW = (p) => toW(unit([(Number(p[0]) - cx) / f, -(Number(p[1]) - cy) / f, -1]));
  // origin: where the symmetry plane meets the floor (centre), else the ground rectangle's middle, else the image centre
  let O = from.centre;
  if (O !== undefined && !isUV(O)) throw new Error('fit.from.centre must be [u, v]: an image point on the floor under the symmetry plane');
  if (O === undefined) { O = mid ?? [cx, cy]; assumed.push(mid ? 'the origin is the middle of the ground rectangle (give centre:[u,v] for the floor point under the symmetry plane)' : 'the origin is the floor under the image centre (give centre:[u,v])'); }
  const dO = rayW(O);
  if (dO[1] >= -1e-6) throw new Error(`fit.from: the origin point [${O.join(', ')}] is above the solved horizon (its ray never meets the floor): check centre / ground`);
  let C = mul(dO, 1 / dO[1]);  // camera height 1 m: C + t dO = 0 -> C = -t dO with t = 1 / -dO.y
  const onFloor = (p, Cc) => { const d = rayW(p); return d[1] < -1e-9 ? add(Cc, mul(d, -Cc[1] / d[1])) : null; };
  const pairPts = (Cc) => sym.map((p) => {
    const l = rayW(p.l), r = rayW(p.r);
    // s l.x + t r.x = -2 C.x; s l.y - t r.y = 0; s l.z - t r.z = 0 (least squares)
    const A = [[l[0], r[0]], [l[1], -r[1]], [l[2], -r[2]]], b = [-2 * Cc[0], 0, 0];
    const m00 = A.reduce((q, a) => q + a[0] * a[0], 0), m01 = A.reduce((q, a) => q + a[0] * a[1], 0), m11 = A.reduce((q, a) => q + a[1] * a[1], 0), b0 = A.reduce((q, a, i) => q + a[0] * b[i], 0), b1 = A.reduce((q, a, i) => q + a[1] * b[i], 0);
    const det = m00 * m11 - m01 * m01;
    if (Math.abs(det) < 1e-12) return null;
    const ss = (b0 * m11 - b1 * m01) / det, tt = (m00 * b1 - m01 * b0) / det;
    const L = add(Cc, mul(l, ss)), R = add(Cc, mul(r, tt)), X = Math.abs(L[0] - R[0]) / 2;
    return { id: p.id, P: [X, (L[1] + R[1]) / 2, (L[2] + R[2]) / 2], leftIsNeg: L[0] < R[0] };
  });
  // scale: a length on the floor or across a mirror pair
  let scale = 1;
  const Ln = from.length;
  if (Ln !== undefined) {
    if (!Ln || !isUV(Ln.a) || !isUV(Ln.b) || !(Number(Ln.metres) > 0)) throw new Error('fit.from.length must be {a:[u,v], b:[u,v], metres, on?:"ground"|"pair"} (two image points a known distance apart)');
    let d = null;
    if ((Ln.on ?? 'ground') === 'ground') { const A = onFloor(Ln.a, C), B = onFloor(Ln.b, C); if (A && B) d = Math.hypot(...sub(A, B)); }
    else { const q = pairPts(C); const k = sym.findIndex((p) => Math.hypot(p.l[0] - Ln.a[0], p.l[1] - Ln.a[1]) + Math.hypot(p.r[0] - Ln.b[0], p.r[1] - Ln.b[1]) < 4 || Math.hypot(p.l[0] - Ln.b[0], p.l[1] - Ln.b[1]) + Math.hypot(p.r[0] - Ln.a[0], p.r[1] - Ln.a[1]) < 4); if (k >= 0 && q[k]) d = 2 * q[k].P[0]; }
    if (!(d > 1e-9)) throw new Error(`fit.from.length: the two points ${Ln.on === 'pair' ? 'are not one of the symmetry pairs' : 'do not both lie on the floor below the horizon'}`);
    scale = Number(Ln.metres) / d;
  } else assumed.push('no length: the scale is a guess (camera 1 m above the floor); add length:{a, b, metres}');
  C = mul(C, scale);
  const pts = pairPts(C).filter(Boolean);
  // camera object
  const xc = toW([1, 0, 0]), yc = toW([0, 1, 0]), zc = toW([0, 0, 1]), dist = Math.max(1e-3, Math.hypot(...C));
  const fov = (2 * Math.atan(H / 2 / f)) / D2R;
  const camera = { pos: C.map(r3), look: sub(C, mul(zc, dist)).map(r3), up: yc.map((v) => Math.round(v * 1e4) / 1e4), fov: r3(fov), fov_axis: 'vertical', size: [W, H], offset: [0, 0] };
  const project = (X) => { const q = sub(X, C), d = -dot(q, zc); return d > 1e-6 ? [cx + (f * dot(q, xc)) / d, cy - (f * dot(q, yc)) / d] : null; };
  // residuals: each line's far end off the line from its near end to its family's vanishing point; pairs reprojected
  const vpPx = (v) => (Math.abs(v[2]) > 1e-12 ? { p: [cx + (v[0] / v[2]) * s, cy + (v[1] / v[2]) * s] } : { d: [v[0], v[1]] });
  const lineRes = ([a, b], v) => { const V = vpPx(v), dir = V.p ? [V.p[0] - a[0], V.p[1] - a[1]] : V.d, n = Math.hypot(dir[0], dir[1]) || 1; return Math.abs((b[0] - a[0]) * dir[1] - (b[1] - a[1]) * dir[0]) / n; };
  const res = {};
  if (fams) res.ground = [...fams[0].map((x) => lineRes(x, vA)), ...fams[1].map((x) => lineRes(x, vB))].map(r3);
  if (vert.length >= 2) res.vertical = vert.map((x) => lineRes(x, vV)).map(r3);
  if (sym.length) res.symmetry = pts.map((q, i) => { const p = sym[i], L = project([q.leftIsNeg ? -q.P[0] : q.P[0], q.P[1], q.P[2]]), R = project([q.leftIsNeg ? q.P[0] : -q.P[0], q.P[1], q.P[2]]); return L && R ? r3((Math.hypot(L[0] - p.l[0], L[1] - p.l[1]) + Math.hypot(R[0] - p.r[0], R[1] - p.r[1])) / 2) : null; });
  const all = Object.values(res).flat().filter((x) => x !== null);
  const rms = all.length ? Math.sqrt(all.reduce((q, x) => q + x * x, 0) / all.length) : 0;
  const diag = Math.hypot(W, H);
  let confidence = rms > diag * 0.02 ? 'low' : rms > diag * 0.006 ? 'medium' : 'high';
  if (!fs.length && opts.fov === undefined) confidence = 'low';
  if (assumed.some((x) => /no length/.test(x)) && confidence === 'high') confidence = 'medium';
  const ext = Math.max(Ln ? Number(Ln.metres) : 0, ...pts.map((q) => 2 * Math.hypot(...q.P)), 1e-3);
  const pl = plausibility({ fov, dist, extent: ext, height: C[1] });
  notes.push(...pl);
  confidence = lowered(confidence, pl);
  return { camera, rms_px: r3(rms), residuals_px: res, confidence, points: Object.fromEntries(pts.map((q) => [q.id, q.P.map(r3)])), look_down_deg: r3(Math.asin(Math.max(-1, Math.min(1, zc[1]))) / D2R), from: 'image cues (vanishing points, floor, symmetry)', ...(assumed.length ? { assumed } : {}), ...(notes.length ? { note: notes.join('; ') } : {}) };
}
