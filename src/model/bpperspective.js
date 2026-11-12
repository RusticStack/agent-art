// T2 (D2): perspective photos. A camera is fitted from vanishing lines (marked by the user, or detected as long
// straight edges grouped by the point they run to): two square directions that meet in finite vanishing points give
// the focal length (principal point = the image centre); the third direction is their cross product. The traced
// outline is then rectified onto the side (length x up), top (length x across) and front (across x up) planes: each
// image point is cast along its viewing ray onto the plane (any parallel plane gives the same shape up to scale).
// Only the outline of a face lying in that plane is exact; the confidence says how far to trust each view, and the
// caller refuses to store an outline below the threshold.
import { innerEdges } from './bpinner.js';

const D2R = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-15 ? a.map((x) => x / l) : null; };
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Smallest-eigenvalue eigenvector of a symmetric 3x3 matrix (Jacobi). */
function smallestEigen(A0) {
  const A = A0.map((r) => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += A[p][q] * A[p][q];
    if (off < 1e-24) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(A[p][q]) < 1e-30) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 3; k++) { const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 3; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  let m = 0; for (let i = 1; i < 3; i++) if (A[i][i] < A[m][m]) m = i;
  return [V[0][m], V[1][m], V[2][m]];
}

/**
 * The vanishing point of a family of image lines [[x0,y0,x1,y1],..] (px). -> {v: homogeneous [x,y,w] (w ~ 0: at
 * infinity), finite, residual_deg (mean angle between each line and the direction to the point)}.
 */
export function vanishingPoint(lines, W, H) {
  if (!Array.isArray(lines) || lines.length < 2) throw new Error('each line family needs 2 or more lines [x0, y0, x1, y1] (px) that are parallel in the world');
  const s = Math.max(W, H) / 2, cx = W / 2, cy = H / 2;
  const n = ([x, y]) => [(x - cx) / s, (y - cy) / s, 1];
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const L of lines) {
    if (!Array.isArray(L) || L.length !== 4 || !L.every(Number.isFinite)) throw new Error('a vanishing line must be [x0, y0, x1, y1] (pixels of the image)');
    const l = cross(n([L[0], L[1]]), n([L[2], L[3]])), k = Math.hypot(l[0], l[1]) || 1, w = Math.hypot(L[2] - L[0], L[3] - L[1]);
    const ln = l.map((x) => x / k);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += w * ln[i] * ln[j];
  }
  const e = smallestEigen(M);
  const finite = Math.abs(e[2]) > 1e-3 * Math.hypot(e[0], e[1]);
  const v = finite ? [e[0] / e[2] * s + cx, e[1] / e[2] * s + cy, 1] : [e[0], e[1], 0];
  let res = 0;
  for (const L of lines) {
    const m = [(L[0] + L[2]) / 2, (L[1] + L[3]) / 2], d = [L[2] - L[0], L[3] - L[1]];
    const t = finite ? [v[0] - m[0], v[1] - m[1]] : [v[0], v[1]];
    const c = Math.abs(d[0] * t[0] + d[1] * t[1]) / ((Math.hypot(...d) * Math.hypot(...t)) || 1);
    res += Math.acos(Math.min(1, c)) / D2R;
  }
  return { v, finite, residual_deg: +(res / lines.length).toFixed(2) };
}

/** Straight segments from the image's strong edges, grouped into up to three vanishing families (detected lines). */
export function detectLines(img, { min_len } = {}) {
  const { width: W, height: H } = img, all = new Uint8Array(W * H).fill(1);
  const minL = min_len ?? Math.max(16, Math.round(Math.min(W, H) * 0.08));
  const segs = [];
  for (const c of innerEdges(img, all, { rim_px: -1, min_px: minL, simplify_px: 1.2, max: 200 })) {
    for (let i = 0; i + 1 < c.pts.length; i++) { const [a, b] = [c.pts[i], c.pts[i + 1]]; if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= minL) segs.push([a[0], a[1], b[0], b[1]]); }
  }
  segs.sort((p, q) => Math.hypot(q[2] - q[0], q[3] - q[1]) - Math.hypot(p[2] - p[0], p[3] - p[1]));
  let pool = segs.slice(0, 48);
  const fams = [];
  const meets = (s, v) => { const m = [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2], d = [s[2] - s[0], s[3] - s[1]], t = v[2] ? [v[0] / v[2] - m[0], v[1] / v[2] - m[1]] : [v[0], v[1]]; return Math.abs(d[0] * t[1] - d[1] * t[0]) / ((Math.hypot(...d) * Math.hypot(...t)) || 1) < Math.sin(2 * D2R); };
  for (let f = 0; f < 3 && pool.length >= 2; f++) {
    let best = null;
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      const a = pool[i], b = pool[j];
      const v = cross(cross([a[0], a[1], 1], [a[2], a[3], 1]), cross([b[0], b[1], 1], [b[2], b[3], 1]));
      const sc = Math.hypot(...v); if (!(sc > 0)) continue;
      const vv = v.map((x) => x / sc);
      const inl = pool.filter((s) => meets(s, vv));
      const len = inl.reduce((acc, s) => acc + Math.hypot(s[2] - s[0], s[3] - s[1]), 0);
      if (inl.length >= 3 && (!best || len > best.len)) best = { inl, len }; // two lines always meet: a family needs 3
    }
    if (!best) break;
    fams.push(best.inl);
    pool = pool.filter((s) => !best.inl.includes(s));
  }
  // the family closest to the image vertical is "y"; the longer of the others is "x" (the length), the other "z"
  const vert = (F) => F.reduce((acc, s) => acc + Math.abs(s[3] - s[1]) / (Math.hypot(s[2] - s[0], s[3] - s[1]) || 1), 0) / F.length;
  const out = {};
  const byV = fams.slice().sort((a, b) => vert(b) - vert(a));
  if (fams.length === 3 && vert(byV[0]) > 0.8) { out.y = byV[0]; fams.splice(fams.indexOf(byV[0]), 1); }
  fams.sort((a, b) => b.reduce((s, q) => s + Math.hypot(q[2] - q[0], q[3] - q[1]), 0) - a.reduce((s, q) => s + Math.hypot(q[2] - q[0], q[3] - q[1]), 0));
  if (fams[0]) out.x = fams[0];
  if (fams[1]) { if (!out.y && vert(fams[1]) > 0.8) out.y = fams[1]; else out.z = fams[1]; }
  return out;
}

/**
 * Fit the camera. lines {x, z, y?} (families of image lines parallel in the world: x = along the object's length, z =
 * across it on the ground, y = vertical). -> {f (px), fov_deg, dirs {x, y, z} (unit camera-space directions, signs
 * so +x runs to the image right, +y up), vp, residual_deg, ortho_deg, why: [] (empty = usable)}
 */
export function fitPerspective(lines, W, H) {
  const why = [], vp = {};
  for (const k of ['x', 'y', 'z']) if (lines[k] && lines[k].length >= 2) vp[k] = vanishingPoint(lines[k], W, H);
  const fin = Object.entries(vp).filter(([, r]) => r.finite);
  if (Object.keys(vp).length < 2) return { why: ['two line families are needed (x along the length and z across it, or y vertical): give lines:{x:[[x0,y0,x1,y1],..], z:[..]}'] };
  if (fin.length < 2) return { why: ['the lines of at least two families are parallel in the image: the photo is close to orthographic, so trace it directly (no perspective option)'] };
  const c = [W / 2, H / 2];
  const [[ka, a], [kb, b]] = fin;
  const f2 = -((a.v[0] - c[0]) * (b.v[0] - c[0]) + (a.v[1] - c[1]) * (b.v[1] - c[1]));
  if (!(f2 > 0)) return { why: [`the ${ka} and ${kb} vanishing points do not belong to two square directions seen by one camera (no real focal length); check that the families are perpendicular in the world`] };
  const f = Math.sqrt(f2), fov = (2 * Math.atan(H / 2 / f)) / D2R;
  const dirOf = (r) => unit(r.finite ? [(r.v[0] - c[0]) / f, (r.v[1] - c[1]) / f, 1] : [r.v[0], r.v[1], 0]);
  const raw = Object.fromEntries(Object.entries(vp).map(([k, r]) => [k, dirOf(r)]));
  // orthogonal frame from the two finite families; the third is their cross product
  const d = {};
  d[ka] = raw[ka];
  d[kb] = unit(raw[kb].map((x, i) => x - dot(raw[kb], d[ka]) * d[ka][i]));
  const kc = ['x', 'y', 'z'].find((k) => k !== ka && k !== kb);
  d[kc] = unit(cross(d[ka], d[kb]));
  const ortho = Math.abs(90 - Math.acos(Math.max(-1, Math.min(1, dot(raw[ka], raw[kb])))) / D2R);
  if (raw[kc]) { const e = Math.acos(Math.min(1, Math.abs(dot(raw[kc], d[kc])))) / D2R; if (e > 6) why.push(`the third family (${kc}) disagrees with the other two by ${e.toFixed(1)} deg`); }
  // signs: +x toward the image right, +y up (image y grows down), +z toward the camera (right-handed frame)
  if (d.x[0] < 0 || (Math.abs(d.x[0]) < 1e-6 && d.x[1] > 0)) d.x = d.x.map((v) => -v);
  if (d.y[1] > 0) d.y = d.y.map((v) => -v);
  d.z = unit(cross(d.x, d.y));
  if (fov < 8 || fov > 130) why.push(`the fitted field of view (${fov.toFixed(1)} deg) is implausible; mark longer lines farther apart`);
  const residual = Math.max(...Object.values(vp).map((r) => r.residual_deg));
  if (residual > 3) why.push(`the lines of one family do not meet in one point (${residual.toFixed(1)} deg off); remove lines that are not parallel in the world`);
  return { f, fov_deg: fov, dirs: d, vp, residual_deg: residual, ortho_deg: ortho, why };
}

const PLANES = { side: ['x', 'y'], top: ['x', 'z'], front: ['z', 'y'] };
/**
 * Rectify image points (px) onto a view plane of the fitted camera. -> {pts: plane coords (u right, v up; arbitrary
 * scale), obliq (0..1: mean |cos| between the rays and the plane normal; 0 = seen edge on), ok}
 */
export function rectify(cam, pts, view, W, H) {
  const [a, b] = PLANES[view], d1 = cam.dirs[a], d2 = cam.dirs[b], n = unit(cross(d1, d2));
  const c = [W / 2, H / 2];
  let sgn = 0, ok = true, ob = 0;
  const out = pts.map(([x, y]) => {
    const r = unit([(x - c[0]) / cam.f, (y - c[1]) / cam.f, 1]), nr = dot(n, r);
    if (!sgn) sgn = Math.sign(nr) || 1;
    if (Math.sign(nr) !== sgn || Math.abs(nr) < 1e-4) ok = false;
    ob += Math.abs(nr);
    const X = r.map((v) => v / Math.max(1e-4, Math.abs(nr))); // in front of the camera
    return [dot(X, d1), dot(X, d2)]; // u along d1, v along d2 (+y is up, +x to the image right)
  });
  return { pts: out, obliq: pts.length ? ob / pts.length : 0, ok };
}

/** Confidence 0..1 of one rectified view from the camera fit and how squarely the plane is seen. */
export function viewConfidence(cam, obliq, detected) {
  if (cam.why && cam.why.length && !cam.f) return 0;
  const res = Math.max(0, 1 - cam.residual_deg / 4), orth = Math.max(0, 1 - cam.ortho_deg / 15), ob = Math.min(1, obliq / 0.35);
  return r3(res * orth * ob * (detected ? 0.85 : 1) * (cam.why.length ? 0.6 : 1));
}

/**
 * from_image perspective:true | {lines?:{x, z, y?}, min_confidence?:0.5}: trace the silhouette, fit the camera, return
 * the outline rectified onto every view with its confidence. f = the from_image options. -> {reliable, why, camera,
 * confidence:{side, top, front}, candidates:{view: {pts}}, lines, detected}
 */
export function perspectiveOutlines(img, f, view, trace) {
  const P = f.perspective === true ? {} : f.perspective;
  if (!P || typeof P !== 'object') throw new Error('from_image perspective must be true (detect the vanishing lines) or {lines:{x:[[x0,y0,x1,y1],..], z:[..], y?:[..]}, min_confidence?:0.5}');
  if (f.crop !== undefined || f.flip !== undefined) throw new Error('from_image perspective cannot be combined with crop or flip (the camera is fitted to the whole image as given)');
  const { width: W, height: H } = img, detected = !P.lines;
  const lines = P.lines ?? detectLines(img);
  const cam = fitPerspective(lines, W, H);
  const minC = Number.isFinite(Number(P.min_confidence)) ? Number(P.min_confidence) : 0.5;
  const counts = Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, Array.isArray(v) ? v.length : 0]));
  if (!cam.f) return { reliable: false, why: cam.why, lines: counts, detected };
  const sil = trace(img, { width_m: W, keep: 1 });
  if (!sil.length) return { reliable: false, why: ['no object found against the backdrop (set backdrop, select, box or seed)'], lines: counts, detected };
  const px = sil[0].pts.map(([u, v]) => [u, H - v]);
  const conf = {}, cands = {};
  let sideH = null;
  for (const v of ['side', 'top', 'front']) {
    const r = rectify(cam, px, v, W, H);
    conf[v] = r.ok ? viewConfidence(cam, r.obliq, detected) : 0;
    const b = [Math.min(...r.pts.map((q) => q[0])), Math.min(...r.pts.map((q) => q[1])), Math.max(...r.pts.map((q) => q[0])), Math.max(...r.pts.map((q) => q[1]))];
    // each plane has its own scale: side and top by the length (size_m, else width_m), front by the side's height
    const want = v === 'front' ? sideH : Number(f.size_m ?? f.width_m ?? 1);
    const s = v === 'front' ? (want && b[3] > b[1] ? want / (b[3] - b[1]) : 1) : want / Math.max(1e-9, b[2] - b[0]);
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    let pts = r.pts.map(([x, y]) => [Math.round((x - cx) * s * 1e4) / 1e4, Math.round((y - cy) * s * 1e4) / 1e4]);
    if (area(pts) < 0) pts = pts.reverse();
    if (v === 'side') sideH = (b[3] - b[1]) * s;
    cands[v] = { pts };
  }
  const why = [...cam.why];
  if (conf[view] < minC) why.push(`the ${view} outline has confidence ${conf[view]} (under ${minC}): the ${view} plane is seen too obliquely or the lines disagree; mark more lines, use another photo, or draw the outline by hand`);
  return { reliable: conf[view] >= minC && !cam.why.length, why, camera: { focal_px: r3(cam.f), fov_deg: r3(cam.fov_deg), residual_deg: cam.residual_deg, ortho_deg: r3(cam.ortho_deg) }, confidence: conf, candidates: cands, lines: counts, detected };
}
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
