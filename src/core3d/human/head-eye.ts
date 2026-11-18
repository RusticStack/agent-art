// P7.10 face route: the eye as a separate low-poly eyeball behind lids that move.
//
// The ball is a coarse faceted ball about its own centre (an eye bone): a flat square iris face
// on the gaze axis (one dark face), a ring of four sclera faces round it (from the front the left
// and right ones show beside the iris; the top and bottom ones sit under the lids), and a back
// of twelve triangles. Its corners lie on a sphere of `radius`; its nearest face is the iris
// plane at radius cos(irisAngle).
//
// The lids are plane loops of the head: the lid ring on the skin, and an inner ring on a sphere of
// `innerRadius` about the eye centre, inside every face of the ball, so the lid's edge band always
// cuts through the ball (no gap) and the skin round the opening stays outside the ball's corners
// (no poke-through). Blink and gaze are rotations about the eye centre: the ball turns on its
// centre; the upper lid turns down about the centre's left-right axis, which keeps the inner ring
// on its sphere.
type V3 = [number, number, number];

export interface EyeSpec {
  /** Corner sphere of the ball (mm, female base; scaled with the head). */
  radius: number;
  /** The ball's centre behind the mean of the six lid-ring corners (mm): the least; the build moves it back for clearance. */
  back: number;
  /** Polar angles (degrees from the gaze axis) of the iris corners, the sclera ring, the back ring. */
  irisAngle: number;
  scleraAngle: number;
  /** Azimuths (degrees from the eye's outer side) of the iris and sclera corners in the first quadrant. */
  irisAz: number;
  scleraAz: number;
  backAngle: number;
  /** Clearance (mm) of every face round the eye (but the lid's edge band) outside the ball's corner sphere. */
  clear: number;
  /** Share of the sideways part kept in the lid's edge band direction (1: straight to the centre). */
  inward: number;
  /** The lid's inner ring: its sphere about the eye centre (mm), inside the iris plane. */
  innerRadius: number;
  /** Share of the lid turn that the crease row follows; the lower lid's share of a blink. */
  creaseFollow: number;
  lowerBlink: number;
  /** Share of the gaze pitch that the upper and lower lids follow. */
  lidFollow: [number, number];
}

export const EYE: EyeSpec = {
  radius: 12,
  back: 10.5,
  irisAngle: 36,
  scleraAngle: 68,
  irisAz: 45,
  scleraAz: 22,
  backAngle: 125,
  innerRadius: 8.5,
  clear: 0.8,
  inward: 0.35,
  creaseFollow: 0.35,
  lowerBlink: 0.2,
  lidFollow: [0.3, 0.2],
};

export const UPPER_LID = ["e_u1", "e_u2", "i_u1", "i_u2"];
export const LOWER_LID = ["e_l1", "e_l2", "i_l1", "i_l2"];
export const CREASE = ["lc1", "lc2"];
export const LID_RING = ["e_in", "e_u1", "e_u2", "e_out", "e_l2", "e_l1"];

const rotX = (p: V3, c: V3, a: number): V3 => {
  const y = p[1] - c[1],
    z = p[2] - c[2];
  return [
    p[0],
    c[1] + y * Math.cos(a) - z * Math.sin(a),
    c[2] + y * Math.sin(a) + z * Math.cos(a),
  ];
};
const rotY = (p: V3, c: V3, a: number): V3 => {
  const x = p[0] - c[0],
    z = p[2] - c[2];
  return [
    c[0] + x * Math.cos(a) + z * Math.sin(a),
    p[1],
    c[2] - x * Math.sin(a) + z * Math.cos(a),
  ];
};

export interface Ball {
  P: number[];
  T: number[];
  zone: string[];
}

/**
 * One eyeball about centre `c` (metres), looking along +z turned by yaw (to its left, +x) and pitch
 * (up), radians. `mirror` builds the right eye (corner order kept so faces stay outward).
 */
export function eyeball(
  c: V3,
  scale: number,
  yaw = 0,
  pitch = 0,
  spec = EYE,
): Ball {
  const R = (spec.radius / 1000) * scale;
  const d2r = Math.PI / 180;
  const at = (polar: number, az: number): V3 => {
    const t = polar * d2r,
      a = az * d2r;
    let p: V3 = [
      c[0] + R * Math.sin(t) * Math.cos(a),
      c[1] + R * Math.sin(t) * Math.sin(a),
      c[2] + R * Math.cos(t),
    ];
    p = rotX(p, c, -pitch);
    p = rotY(p, c, yaw);
    return p;
  };
  const P: V3[] = [];
  const quad = (a: number) => [a, 180 - a, 180 + a, 360 - a];
  const iris = quad(spec.irisAz).map(
    (az) => (P.push(at(spec.irisAngle, az)), P.length - 1),
  );
  const scl = quad(spec.scleraAz).map(
    (az) => (P.push(at(spec.scleraAngle, az)), P.length - 1),
  );
  const bk = [0, 90, 180, 270].map(
    (az) => (P.push(at(spec.backAngle, az)), P.length - 1),
  );
  P.push(at(180, 0));
  const pole = P.length - 1;
  const T: number[] = [],
    zone: string[] = [];
  const tri = (a: number, b: number, d: number, z: string) => (
    T.push(a, b, d),
    zone.push(z)
  );
  // iris (corners counter-clockwise seen from the front, so its normal points along the gaze)
  tri(iris[0], iris[1], iris[2], "iris");
  tri(iris[0], iris[2], iris[3], "iris");
  for (let k = 0; k < 4; k++) {
    const a = iris[k],
      b = iris[(k + 1) % 4],
      sa = scl[k],
      sb = scl[(k + 1) % 4];
    tri(a, sa, sb, "sclera");
    tri(a, sb, b, "sclera");
  }
  // back ring: the back corner k sits between sclera corners k-1 and k (azimuths 0, 90, 180, 270)
  for (let k = 0; k < 4; k++) {
    const s0 = scl[(k + 3) % 4],
      s1 = scl[k],
      b0 = bk[k],
      b1 = bk[(k + 1) % 4];
    tri(s1, b0, b1, "sclera_back");
    tri(s0, b0, s1, "sclera_back");
    tri(b0, pole, b1, "sclera_back");
  }
  // every face outward from the centre
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, d] = [P[T[t]], P[T[t + 1]], P[T[t + 2]]];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const m = [
      (a[0] + b[0] + d[0]) / 3 - c[0],
      (a[1] + b[1] + d[1]) / 3 - c[1],
      (a[2] + b[2] + d[2]) / 3 - c[2],
    ];
    if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0)
      [T[t + 1], T[t + 2]] = [T[t + 2], T[t + 1]];
  }
  return { P: P.flat(), T, zone };
}

/** The nearest distance (mm) from the ball's centre to any of its faces (the lid's inner ring stays inside it). */
export function ballInradius(spec = EYE): number {
  const b = eyeball([0, 0, 0], 1000, 0, 0, spec);
  let m = Infinity;
  for (let t = 0; t < b.T.length; t += 3) {
    const [a, q, d] = [0, 1, 2].map((k) =>
      b.P.slice(b.T[t + k] * 3, b.T[t + k] * 3 + 3),
    );
    const u = [q[0] - a[0], q[1] - a[1], q[2] - a[2]],
      v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]);
    m = Math.min(m, Math.abs(n[0] * a[0] + n[1] * a[1] + n[2] * a[2]) / l);
  }
  return m;
}

export interface EyePose {
  /** 0 open, 1 closed. */
  blink?: number;
  /** Gaze, radians: yaw to the body's left (+x), pitch up. */
  yaw?: number;
  pitch?: number;
}

/**
 * Moves the lids of a template head for a pose: the upper lid (and partly the crease row and lower
 * lid) turned about each eye centre's left-right axis. Returns new positions.
 */
export function poseLids(
  P: ArrayLike<number>,
  names: string[],
  centres: { L: V3; R: V3 },
  pose: EyePose,
  spec = EYE,
): Float64Array {
  const out = Float64Array.from(P);
  const blink = pose.blink ?? 0,
    pitch = pose.pitch ?? 0;
  const get = (n: string): V3 => {
    const i = names.indexOf(n);
    return [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]];
  };
  for (const [side, c] of [
    ["", centres.L],
    ["R.", centres.R],
  ] as const) {
    // the closing angle: the upper ring's middle down onto the lower ring's middle
    const mid = (ns: string[]) =>
      ns
        .map((n) => get(side + n))
        .reduce(
          (s, p) =>
            [
              s[0] + p[0] / ns.length,
              s[1] + p[1] / ns.length,
              s[2] + p[2] / ns.length,
            ] as V3,
          [0, 0, 0] as V3,
        );
    const up = mid(["e_u1", "e_u2"]),
      lo = mid(["e_l1", "e_l2"]);
    const ang = (p: V3) => Math.atan2(p[1] - c[1], p[2] - c[2]);
    const close = ang(up) - ang(lo);
    const turn = (ns: string[], a: number) => {
      for (const n of ns) {
        const i = names.indexOf(side + n);
        const p = rotX([out[i * 3], out[i * 3 + 1], out[i * 3 + 2]], c, a);
        out.set(p, i * 3);
      }
    };
    // a positive rotX angle turns +z toward -y (down): the upper lid closes by a positive turn
    const upA =
      blink * close * (1 - spec.lowerBlink) - pitch * spec.lidFollow[0];
    const loA = -blink * close * spec.lowerBlink - pitch * spec.lidFollow[1];
    turn(UPPER_LID, upA);
    turn(CREASE, upA * spec.creaseFollow);
    turn(LOWER_LID, loA);
  }
  return out;
}
