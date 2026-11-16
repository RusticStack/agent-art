// Small vector, quaternion and rigid-transform maths for the rig layer. Metres and radians
// inside; the statements speak degrees. Quaternions are [x, y, z, w]; matrices for the file are
// 4 x 4 column-major (glTF's order).

export type V3 = [number, number, number];
export type Quat = [number, number, number, number];
/** A rigid transform: rotate by q, then move by t. */
export interface Rigid {
  q: Quat;
  t: V3;
}

export const DEG = Math.PI / 180;

export const add = (a: V3, b: V3): V3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub = (a: V3, b: V3): V3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: V3, b: V3): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (a: V3): V3 => {
  const l = len(a);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
export const lerp = (a: V3, b: V3, s: number): V3 => [
  a[0] + (b[0] - a[0]) * s,
  a[1] + (b[1] - a[1]) * s,
  a[2] + (b[2] - a[2]) * s,
];
/** The part of v at right angles to the unit vector u. */
export const perp = (v: V3, u: V3): V3 => sub(v, scl(u, dot(v, u)));
/** Mirror across the plane x = 0. */
export const mirrorX = (v: V3): V3 => [-v[0], v[1], v[2]];

export const QI: Quat = [0, 0, 0, 1];

export function qMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
export function qNorm(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
export function qAxis(axis: V3, angle: number): Quat {
  const a = norm(axis);
  const s = Math.sin(angle / 2);
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)];
}
export function qRot(q: Quat, v: V3): V3 {
  // v + 2 w (u x v) + 2 u x (u x v)
  const u: V3 = [q[0], q[1], q[2]];
  const c1 = cross(u, v);
  const c2 = cross(u, c1);
  return [
    v[0] + 2 * (q[3] * c1[0] + c2[0]),
    v[1] + 2 * (q[3] * c1[1] + c2[1]),
    v[2] + 2 * (q[3] * c1[2] + c2[2]),
  ];
}
/** The shortest rotation taking unit a to unit b. */
export function qFromTo(a: V3, b: V3): Quat {
  const d = dot(a, b);
  if (d < -0.999999) {
    const ax =
      len(cross([1, 0, 0], a)) > 1e-6
        ? cross([1, 0, 0], a)
        : cross([0, 1, 0], a);
    return qAxis(ax, Math.PI);
  }
  const c = cross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}
/** Spherical blend, shortest way round. */
export function qSlerp(a: Quat, b: Quat, s: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) {
    d = -d;
    bb = [-b[0], -b[1], -b[2], -b[3]];
  }
  if (d > 0.9995)
    return qNorm([
      a[0] + (bb[0] - a[0]) * s,
      a[1] + (bb[1] - a[1]) * s,
      a[2] + (bb[2] - a[2]) * s,
      a[3] + (bb[3] - a[3]) * s,
    ]);
  const th = Math.acos(d);
  const k0 = Math.sin((1 - s) * th) / Math.sin(th);
  const k1 = Math.sin(s * th) / Math.sin(th);
  return [
    a[0] * k0 + bb[0] * k1,
    a[1] * k0 + bb[1] * k1,
    a[2] * k0 + bb[2] * k1,
    a[3] * k0 + bb[3] * k1,
  ];
}
/** Angle of a rotation, radians, 0..pi. */
export const qAngle = (q: Quat): number =>
  2 * Math.acos(Math.min(1, Math.abs(qNorm(q)[3])));

/** Rotation matrix (row-major 3 x 3) of a unit quaternion. */
export function qMat(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}
/** Unit quaternion of a rotation matrix given by its columns. */
export function qFromBasis(X: V3, Y: V3, Z: V3): Quat {
  const m00 = X[0],
    m10 = X[1],
    m20 = X[2];
  const m01 = Y[0],
    m11 = Y[1],
    m21 = Y[2];
  const m02 = Z[0],
    m12 = Z[1],
    m22 = Z[2];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  return qNorm(q);
}

/**
 * A bone's own angles, degrees: x bends (the bone's main hinge), y twists about the bone, z
 * moves it sideways. The rotation is Rz(z) Rx(x) Ry(y): twist first, then bend, then side.
 */
export function qOfAngles(a: { x?: number; y?: number; z?: number }): Quat {
  const qx = qAxis([1, 0, 0], (a.x ?? 0) * DEG);
  const qy = qAxis([0, 1, 0], (a.y ?? 0) * DEG);
  const qz = qAxis([0, 0, 1], (a.z ?? 0) * DEG);
  return qMul(qz, qMul(qx, qy));
}
/** The angles (degrees) of a local rotation, inverse of qOfAngles. */
export function anglesOfQ(q: Quat): { x: number; y: number; z: number } {
  const R = qMat(qNorm(q));
  const sx = Math.max(-1, Math.min(1, R[7]));
  const x = Math.asin(sx);
  let y: number, z: number;
  if (Math.abs(sx) < 0.99999) {
    y = Math.atan2(-R[6], R[8]);
    z = Math.atan2(-R[1], R[4]);
  } else {
    y = 0;
    z = Math.atan2(R[3], R[0]);
  }
  return { x: x / DEG, y: y / DEG, z: z / DEG };
}

export const rigidI = (): Rigid => ({ q: [0, 0, 0, 1], t: [0, 0, 0] });
/** a then b applied: first b, then a (a * b). */
export function rMul(a: Rigid, b: Rigid): Rigid {
  return { q: qNorm(qMul(a.q, b.q)), t: add(qRot(a.q, b.t), a.t) };
}
export function rInv(a: Rigid): Rigid {
  const qi = qConj(a.q);
  return { q: qi, t: scl(qRot(qi, a.t), -1) };
}
export const rApply = (a: Rigid, p: V3): V3 => add(qRot(a.q, p), a.t);

/** Column-major 4 x 4 of a rigid transform. */
export function rMat4(a: Rigid): number[] {
  const R = qMat(a.q);
  return [
    R[0],
    R[3],
    R[6],
    0,
    R[1],
    R[4],
    R[7],
    0,
    R[2],
    R[5],
    R[8],
    0,
    a.t[0],
    a.t[1],
    a.t[2],
    1,
  ];
}
/** Rigid transform of a column-major 4 x 4 without scale. */
export function rOfMat4(m: ArrayLike<number>): Rigid {
  const X: V3 = norm([m[0], m[1], m[2]]);
  const Y: V3 = norm([m[4], m[5], m[6]]);
  const Z: V3 = norm([m[8], m[9], m[10]]);
  return { q: qFromBasis(X, Y, Z), t: [m[12], m[13], m[14]] };
}

/** Round to a tenth of a millimetre, for replies. */
export const mm = (m: number): number => Math.round(m * 10000) / 10;
export const r1 = (v: number): number => Math.round(v * 10) / 10;
export const fmtV = (v: V3): string =>
  `[${v.map((x) => Math.round(x * 1000) / 1000).join(", ")}]`;
