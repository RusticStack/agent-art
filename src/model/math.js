// Vector and 3x4 affine matrix helpers shared by the model builders (moved from model3d.js).

// ---------- vector / matrix ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// 3x4 affine matrices, row-major: [m00 m01 m02 tx, m10 m11 m12 ty, m20 m21 m22 tz]
export const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export function matMul(A, B) {
  const r = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) r[i * 4 + j] = A[i * 4] * B[j] + A[i * 4 + 1] * B[4 + j] + A[i * 4 + 2] * B[8 + j];
    r[i * 4 + 3] = A[i * 4] * B[3] + A[i * 4 + 1] * B[7] + A[i * 4 + 2] * B[11] + A[i * 4 + 3];
  }
  return r;
}
const snap = (v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);
const cs = (deg) => { const r = (deg * Math.PI) / 180; return [snap(Math.cos(r)), snap(Math.sin(r))]; };
export const mT = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const mS = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
export const mRX = (d) => { const [c, s] = cs(d); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
export const mRY = (d) => { const [c, s] = cs(d); return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0]; };
export const mRZ = (d) => { const [c, s] = cs(d); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
export const applyP = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
export const det3 = (M) => M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8]);
/** Cofactor matrix (= det * inverse-transpose): transforms normals. */
function cofactor(M) {
  const [a, b, c, , d, e, f, , g, h, i] = M;
  return [e * i - f * h, f * g - d * i, d * h - e * g, 0, c * h - b * i, a * i - c * g, b * g - a * h, 0, b * f - c * e, c * d - a * f, a * e - b * d, 0];
}

// part vectors: undefined -> [d,d,d], number -> [v,v,v], array -> numbers (missing = d)
const vec3 = (v, d = 0) => (v === undefined || v === null ? [d, d, d] : typeof v === 'number' ? [v, v, v] : [Number(v[0] ?? d), Number(v[1] ?? d), Number(v[2] ?? d)]);

export { add, sub, cross, dot, len, norm, cofactor, vec3 };
