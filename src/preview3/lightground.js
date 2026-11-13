// X6: the key light of a reference when the ground is part of the model (a mat, a floor sheet, a table top built as a
// part). The ground triangles are the shadow receiver; everything else casts. Pure maths on triangles and the
// reference pixels, like lightest.js:
// - the receiver's plane is fitted to its triangles (any orientation: a mat lying on y, or a vertical sheet);
// - the tone across the receiver is fitted as a plane in its own coordinates, robustly (shadows and bright paint left
//   out): that is the light's falloff (where the receiver is brighter, and by how much);
// - the shadow is what is darker than that fit; the casters are projected along a candidate light direction onto the
//   plane and the direction whose shadow best overlaps it wins.
import { camOf } from '../model/formcam.js';
import { rasterFaces, fillTri, sampleRef, sizeFor, searchSphere, level, dirOf } from './lightest.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const D2R = Math.PI / 180;

/** The receiver's plane: area-weighted normal (turned toward the camera) and its top surface. -> {n, d, e1, e2} | null */
export function receiverPlane(Tr, camPos) {
  let N = [0, 0, 0];
  const n = Tr.length / 9;
  for (let t = 0; t < n; t++) {
    const o = t * 9, A = [Tr[o], Tr[o + 1], Tr[o + 2]], c = cross(sub([Tr[o + 3], Tr[o + 4], Tr[o + 5]], A), sub([Tr[o + 6], Tr[o + 7], Tr[o + 8]], A));
    const s = dot(c, sub(camPos, A)) < 0 ? -1 : 1;
    N = [N[0] + c[0] * s, N[1] + c[1] * s, N[2] + c[2] * s];
  }
  if (!(Math.hypot(...N) > 1e-12)) return null;
  N = unit(N);
  // again with the faces along that normal only (the rim faces of a thin sheet tip it otherwise)
  let N2 = [0, 0, 0];
  for (let t = 0; t < n; t++) {
    const o = t * 9, A = [Tr[o], Tr[o + 1], Tr[o + 2]], c = cross(sub([Tr[o + 3], Tr[o + 4], Tr[o + 5]], A), sub([Tr[o + 6], Tr[o + 7], Tr[o + 8]], A)), cl = Math.hypot(...c);
    if (!(cl > 0)) continue;
    const s = dot(c, N) < 0 ? -1 : 1;
    if (Math.abs(dot(c, N)) / cl < 0.9) continue;
    N2 = [N2[0] + c[0] * s, N2[1] + c[1] * s, N2[2] + c[2] * s];
  }
  if (Math.hypot(...N2) > 1e-12) N = unit(N2);
  // the top surface: the furthest plane offset among faces that face along the normal
  let d = -Infinity;
  for (let t = 0; t < n; t++) {
    const o = t * 9, A = [Tr[o], Tr[o + 1], Tr[o + 2]], c = unit(cross(sub([Tr[o + 3], Tr[o + 4], Tr[o + 5]], A), sub([Tr[o + 6], Tr[o + 7], Tr[o + 8]], A)));
    if (Math.abs(dot(c, N)) < 0.95) continue;
    for (let k = 0; k < 3; k++) d = Math.max(d, dot(N, [Tr[o + k * 3], Tr[o + k * 3 + 1], Tr[o + k * 3 + 2]]));
  }
  if (!Number.isFinite(d)) return null;
  const e1 = unit(Math.abs(N[1]) < 0.9 ? cross([0, 1, 0], N) : cross(N, [1, 0, 0])), e2 = cross(N, e1);
  return { n: N, d, e1, e2 };
}

/** Least squares a + b s + c t over the samples [{s, t, L}] (weights 1). -> [a, b, c] | null */
function fitPlane(S) {
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  for (const q of S) { const x = [1, q.s, q.t]; for (let i = 0; i < 3; i++) { r[i] += x[i] * q.L; for (let j = 0; j < 3; j++) M[i][j] += x[i] * x[j]; } }
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M); if (Math.abs(D) < 1e-12) return null;
  return [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)))) / D);
}

const IMAGE_DIRS = ['right', 'lower right', 'bottom', 'lower left', 'left', 'upper left', 'top', 'upper right'];
/** An image direction (x right, y down) as words. */
export const imageWords = (dx, dy) => IMAGE_DIRS[Math.round((((Math.atan2(dy, dx) / D2R) % 360) + 360) % 360 / 45) % 8];

/**
 * The key light from cast shadows on a receiver that is part of the model. Tc = caster triangles, Tr = receiver
 * triangles (same units as the camera), view = a placed camera, ref = the reference image.
 * -> {azimuth, elevation, dir, confidence, confidence_level, overlap, softness, key_fill, shadow_px, ground_px,
 *     falloff:{toward_model, toward_image, ratio}, receiver:{normal}} | {why, falloff?}
 */
export function lightFromReceiver(Tc, Tr, view, ref, size = 160) {
  const [W, H] = sizeFor(ref, size), cam = camOf({ ...view, size: [W, H] }), nc = Tc.length / 9;
  const T = new Float64Array(Tc.length + Tr.length); T.set(Tc, 0); T.set(Tr, Tc.length);
  const pl = receiverPlane(Tr, cam.pos);
  if (!pl) return { why: 'the ground parts have no area' };
  const { id } = rasterFaces(T, cam, W, H), L = sampleRef(ref, W, H);
  const gpix = [], S = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x; if (id[q] < nc || Number.isNaN(L[q])) continue;
    const r = cam.ray(x + 0.5, y + 0.5), den = dot(pl.n, r); if (Math.abs(den) < 1e-9) continue;
    const t = (pl.d - dot(pl.n, cam.pos)) / den; if (!(t > 0)) continue;
    const P = [cam.pos[0] + r[0] * t, cam.pos[1] + r[1] * t, cam.pos[2] + r[2] * t];
    gpix.push(q); S.push({ q, s: dot(P, pl.e1), t: dot(P, pl.e2), L: L[q] });
  }
  if (gpix.length < 80) return { why: `too little of the ground parts in view (${gpix.length} px at ${W}x${H})` };
  // the tone across the receiver: a plane fit, trimmed of shadows (well below) and paint (well above), three rounds
  let keep = S, f = null;
  for (let it = 0; it < 4; it++) {
    f = fitPlane(keep); if (!f) break;
    const res = S.map((p) => p.L - (f[0] + f[1] * p.s + f[2] * p.t)), sorted = [...res].sort((a, b) => a - b), mad = Math.max(0.01, Math.abs(sorted[Math.floor(sorted.length / 2)]) + 0.5 * (sorted[Math.floor(sorted.length * 0.75)] - sorted[Math.floor(sorted.length * 0.25)]));
    keep = S.filter((p, k) => res[k] > -2.5 * mad && res[k] < 2.5 * mad);
    if (keep.length < 40) { keep = S; break; }
  }
  if (!f) return { why: 'the ground parts give no tone to fit' };
  const model = (p) => Math.max(1e-3, f[0] + f[1] * p.s + f[2] * p.t);
  // falloff: the fitted tone at the receiver's ends, and which way it gets brighter (model and image)
  const vals = S.map(model).sort((a, b) => a - b), lo = vals[Math.floor(vals.length * 0.05)], hi = vals[Math.floor(vals.length * 0.95)];
  const g = Math.hypot(f[1], f[2]), wdir = g > 1e-6 ? unit([pl.e1[0] * f[1] + pl.e2[0] * f[2], pl.e1[1] * f[1] + pl.e2[1] * f[2], pl.e1[2] * f[1] + pl.e2[2] * f[2]]) : null;
  let falloff = { ratio: 1, note: 'the ground is evenly lit (no visible falloff)' };
  if (wdir) {
    let cx = 0, cy = 0, cz = 0; for (const p of S) { const P = [pl.e1[0] * p.s + pl.e2[0] * p.t + pl.n[0] * pl.d, pl.e1[1] * p.s + pl.e2[1] * p.t + pl.n[1] * pl.d, pl.e1[2] * p.s + pl.e2[2] * p.t + pl.n[2] * pl.d]; cx += P[0]; cy += P[1]; cz += P[2]; }
    const C = [cx / S.length, cy / S.length, cz / S.length], a = cam.project(C), b = cam.project([C[0] + wdir[0] * 0.05, C[1] + wdir[1] * 0.05, C[2] + wdir[2] * 0.05]);
    const ratio = +(hi / Math.max(1e-3, lo)).toFixed(2);
    if (ratio >= 1.15) falloff = { toward_model: wdir.map((v) => +v.toFixed(3)), ...(a && b ? { toward_image: imageWords(b[0] - a[0], b[1] - a[1]) } : {}), ratio, note: `the ground is ${ratio}x brighter toward the ${a && b ? `${imageWords(b[0] - a[0], b[1] - a[1])} of the frame` : 'toward_model side'}: a spot or point light on that side (or a weaker ambient) gives the falloff` };
    else falloff = { ratio, note: 'the ground is evenly lit (no visible falloff)' };
  }
  const SH = new Uint8Array(W * H), isG = new Uint8Array(W * H);
  let ns = 0;
  for (const p of S) { isG[p.q] = 1; if (p.L < model(p) * 0.62) { SH[p.q] = 1; ns++; } }
  if (ns < Math.max(12, gpix.length * 0.004)) return { why: 'no cast shadow on the ground parts (they are evenly lit apart from the falloff)', ...(falloff ? { falloff } : {}) };
  const P = new Uint8Array(W * H);
  const predict = (D) => {
    P.fill(0);
    const nl = dot(pl.n, D);
    for (let t = 0; t < nc; t++) {
      const o = t * 9, pts = [];
      for (let k = 0; k < 3; k++) {
        const X = [Tc[o + k * 3], Tc[o + k * 3 + 1], Tc[o + k * 3 + 2]], h = Math.max(0, dot(pl.n, X) - pl.d) / nl;
        const pr = cam.project([X[0] - D[0] * h, X[1] - D[1] * h, X[2] - D[2] * h]); if (!pr) break; pts.push(pr);
      }
      if (pts.length === 3) fillTri(pts, W, H, (q) => { P[q] = 1; });
    }
  };
  const score = (az, el) => {
    const D = dirOf(az, el); if (dot(pl.n, D) < 0.12) return null;
    predict(D);
    let inter = 0, uni = 0;
    for (const q of gpix) { const a = P[q], b = SH[q]; if (a && b) inter++; if (a || b) uni++; }
    return uni ? inter / uni : 0;
  };
  const best = searchSphere(score, -85, 85, 10);
  if (!best || best.s < 0.08) return { why: `no light direction casts the shadow seen on the ground parts (best overlap ${best ? best.s.toFixed(2) : 0})`, ...(falloff ? { falloff } : {}) };
  const D = dirOf(best.az, best.el);
  predict(D);
  let sh = 0, shn = 0;
  for (const p of S) if (P[p.q] && SH[p.q]) { sh += p.L / model(p); shn++; }
  const dark = shn ? sh / shn : 0.3;
  let edge = 0, half = 0;
  const byQ = new Map(S.map((p) => [p.q, p]));
  for (const p of S) {
    const q = p.q, x = q % W, y = (q - x) / W; if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
    const e = P[q] !== P[q - 1] || P[q] !== P[q + 1] || P[q] !== P[q - W] || P[q] !== P[q + W];
    if (!e) continue;
    for (const k of [q - 1, q, q + 1]) { const s = byQ.get(k); if (!s || !isG[k]) continue; edge++; const fr = (s.L / model(s) - dark) / Math.max(1e-6, 1 - dark); if (fr > 0.2 && fr < 0.8) half++; }
  }
  const conf = Math.max(0, Math.min(1, best.s * 1.4 * Math.min(1, ((best.s - Math.max(0, best.second)) / best.s) * 3)));
  return {
    azimuth: +(((best.az % 360) + 360) % 360).toFixed(1), elevation: +best.el.toFixed(1), dir: D.map((v) => +v.toFixed(3)), confidence: +conf.toFixed(2), confidence_level: level(conf),
    overlap: +best.s.toFixed(3), softness: edge ? +Math.min(1, (half / edge) * 1.5).toFixed(2) : null, key_fill: dark > 0.004 ? +Math.min(30, 1 / dark).toFixed(2) : null,
    shadow_px: ns, ground_px: gpix.length, ...(falloff ? { falloff } : {}), receiver: { normal: pl.n.map((v) => +v.toFixed(3)) },
  };
}
